import asyncio,sys
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock
import pytest
sys.path.insert(0,str(Path(__file__).resolve().parents[1] / 'apps/api'))
from app.services import hub_notifications as hub, notification_prefs as prefs

@pytest.mark.parametrize('enabled,access,expected',[(False,True,False),(True,False,False),(True,True,True)])
def test_only_personally_subscribed_authorized_users(monkeypatch,enabled,access,expected):
    db=NS(execute=AsyncMock(return_value=NS(scalars=lambda:NS(all=lambda:[NS(id='employee')]))))
    monkeypatch.setattr(hub.notification_prefs,'kind_config',AsyncMock(return_value={'enabled':True} if enabled else None))
    monkeypatch.setattr(hub,'resolve_tenant_context',AsyncMock(return_value=NS(organization=NS(status='active'),membership=NS(),modules=['content'] if access else [])))
    create=AsyncMock();monkeypatch.setattr(hub.notifications,'create',create)
    event=NS(org_id='org',body='Ошибка',title='Pulse',priority='high',entity_url='https://hub.worldcashbox.ru/sites?tab=connections',idempotency_key='event',kind='hub.connection_failed')
    asyncio.run(hub.deliver_to_subscribers(db,event))
    assert create.await_count==int(expected)
    if expected:
        assert create.await_args.kwargs['user_id']=='employee'
        assert create.await_args.kwargs['org_id']=='org'

def test_subscription_defaults_off_and_merges_existing_prefs():
    assert prefs.merged(None)['kinds']['hub_connections']=={'enabled':False}
    assert prefs.merged({'kinds':{'hub_connections':{'enabled':True}}})['kinds']['hub_connections']['enabled']
    assert prefs.merged(None)['kinds']['hub_service'] == {'enabled':False}
    assert not prefs.merged({'kinds':{'hub_connections':{'enabled':True}}})['kinds']['hub_service']['enabled']


@pytest.mark.parametrize('kind', ['hub.service_degraded', 'hub.service_recovered'])
def test_service_events_use_separate_subscription(monkeypatch, kind):
    event = hub.HubEvent(org_id='org', kind=kind, body='Проверки Pulse', title='Pulse',
                        priority='high', entity_url='https://hub.worldcashbox.ru/plan', idempotency_key='service-id')
    db=NS(execute=AsyncMock(return_value=NS(scalars=lambda:NS(all=lambda:[NS(id='employee')]))))
    config=AsyncMock(return_value={'enabled':True})
    monkeypatch.setattr(hub.notification_prefs,'kind_config', config)
    monkeypatch.setattr(hub,'resolve_tenant_context',AsyncMock(return_value=NS(organization=NS(status='active'),membership=NS(),modules=['content'])))
    create=AsyncMock();monkeypatch.setattr(hub.notifications,'create',create)
    asyncio.run(hub.deliver_to_subscribers(db,event))
    assert config.await_args.args[-1] == 'hub_service'
    assert create.await_args.kwargs['entity_type'] == 'service'

@pytest.mark.parametrize('tampered',[False,True])
@pytest.mark.parametrize('kind',['hub.connection_failed','hub.service_degraded','hub.service_recovered'])
def test_signed_bridge_rejects_tampered_events(monkeypatch,tampered,kind):
    import hashlib,hmac,json,time
    from fastapi import HTTPException
    secret='test-secret';timestamp=str(int(time.time()));path='/api/v1/notifications/hub-events'
    raw=json.dumps({'org_id':'org','kind':kind,'body':'Ошибка','title':'Pulse','priority':'high','entity_url':'https://hub.worldcashbox.ru/sites','idempotency_key':'event'}).encode()
    signature=hmac.new(secret.encode(),f'{timestamp}.POST.{path}.'.encode()+raw,hashlib.sha256).hexdigest()
    request=NS(body=AsyncMock(return_value=raw+b' ' if tampered else raw),url=NS(path=path),headers={'X-Notify-Timestamp':timestamp,'X-Notify-Producer':'hub','X-Notify-Signature':signature})
    monkeypatch.setattr(hub.settings,'hub_events_secret',secret)
    deliver=AsyncMock();monkeypatch.setattr(hub,'deliver_to_subscribers',deliver)
    db=NS(commit=AsyncMock())
    if tampered:
        with pytest.raises(HTTPException) as error: asyncio.run(hub.receive_hub_event(request,db))
        assert error.value.status_code==401
        deliver.assert_not_awaited()
    else:
        assert asyncio.run(hub.receive_hub_event(request,db))=={'accepted':True}
        db.commit.assert_awaited_once()
