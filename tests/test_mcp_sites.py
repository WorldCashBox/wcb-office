import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import tests.support.clients_world  # noqa
from fastapi import HTTPException
from pydantic import ValidationError
from app import mcp_server
from app.services import mcp_sites as sites, mcp_access


class SitesTests(unittest.IsolatedAsyncioTestCase):
    async def test_access(self):
        user = SimpleNamespace(role="manager", modules=["sites"], org_id="wcb")
        self.assertEqual(await mcp_access.available_scopes(None, user), set())
        user.role = "admin"
        scopes = await mcp_access.available_scopes(None, user)
        self.assertIn("sites:chats", scopes)
        self.assertIn("sites:publish", scopes)
        user.modules = ["site"]
        self.assertEqual(await mcp_access.available_scopes(None, user), set())

    async def test_publish_tool_is_registered(self):
        self.assertIn("sites_catalog_publish", mcp_server.TOOLS)
        self.assertEqual(mcp_server.TOOLS["sites_catalog_publish"].scopes, {"sites:publish"})

    async def test_publish_catalog(self):
        expected = uuid4()
        args = sites.Publish(site_key="evobox", expected_observed_release_id=expected)
        with patch.object(sites, "request", AsyncMock(return_value={"id": "release-1", "status": "queued"})) as call:
            result = await sites.publish_catalog(None, None, args)
        self.assertEqual(result.data["status"], "queued")
        self.assertEqual(call.call_args.args[2:], (
            "catalog/releases", "POST", {"expected_observed_release_id": str(expected)}
        ))

    async def test_update(self):
        rev = str(uuid4())
        args = sites.Edit(site_key="evobox", product_id="one", price=0, revision_id=rev)
        payload = {"id": "one", "price": 55, "storefront": {"slug": "one"}}
        card = {"current_revision": {"id": rev, "payload": payload}}
        with patch.object(sites, "request", AsyncMock(side_effect=[card, {"id": "new"}])) as call:
            await sites.edit(None, None, args)
            self.assertEqual(call.call_args.args[2:], ("products/one/revisions", "POST",
                {"base_revision_id": rev, "payload": {**payload, "price": 0}}))
        with patch.object(sites, "request", AsyncMock(return_value=card)) as call:
            args.revision_id = uuid4()
            with self.assertRaises(HTTPException) as error:
                await sites.edit(None, None, args)
            self.assertEqual(error.exception.status_code, 409)
            call.assert_awaited_once()

    async def test_routes(self):
        with self.assertRaises(ValidationError):
            sites.Page(site_key="../other")
        with self.assertRaises(ValidationError):
            sites.Page(site_key="evobox", org_id="other")
        with patch.object(sites, "request", AsyncMock(return_value={"items": []})) as call:
            await sites.chats(None, None, sites.Page(site_key="evobox", offset=20))
            self.assertEqual(call.call_args.args[2], "conversations?offset=20")
