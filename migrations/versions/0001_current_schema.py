"""Baseline: current Office SQLAlchemy schema.

Revision ID: 0001_current_schema
Revises:
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0001_current_schema"
down_revision: Union[str, Sequence[str], None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'audit_events',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('org_id', sa.String(length=100), nullable=False),
        sa.Column('actor_id', sa.UUID(), nullable=True),
        sa.Column('action', sa.String(length=100), nullable=False),
        sa.Column('entity_type', sa.String(length=100), nullable=True),
        sa.Column('entity_id', sa.String(length=255), nullable=True),
        sa.Column('meta', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('ip', sa.String(length=64), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.PrimaryKeyConstraint('id'),
    )

    op.create_index('ix_audit_events_action', 'audit_events', ['action'])
    op.create_index('ix_audit_events_actor_id', 'audit_events', ['actor_id'])
    op.create_index('ix_audit_events_created_at', 'audit_events', ['created_at'])
    op.create_index('ix_audit_events_entity_id', 'audit_events', ['entity_id'])
    op.create_index('ix_audit_events_entity_type', 'audit_events', ['entity_type'])
    op.create_index('ix_audit_events_org_id', 'audit_events', ['org_id'])

    op.create_table(
        'counterparties',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('name', sa.String(length=255), nullable=False),
        sa.Column('type', sa.String(length=50), nullable=False),
        sa.Column('contacts', sa.Text(), nullable=False),
        sa.Column('summary', sa.Text(), nullable=False),
        sa.Column('purpose', sa.Text(), nullable=False),
        sa.Column('notes', sa.Text(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.Column('deleted_at', sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint('id'),
    )

    op.create_table(
        'finance_cursor_payments',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('org_id', sa.String(length=100), nullable=False),
        sa.Column('paid_at', sa.Date(), nullable=False),
        sa.Column('amount_rub', sa.Float(), nullable=False),
        sa.Column('period_from', sa.Date(), nullable=True),
        sa.Column('period_to', sa.Date(), nullable=True),
        sa.Column('note', sa.String(length=500), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.Column('created_by', sa.UUID(), nullable=True),
        sa.PrimaryKeyConstraint('id'),
    )

    op.create_index('ix_finance_cursor_payments_org_id', 'finance_cursor_payments', ['org_id'])
    op.create_index('ix_finance_cursor_payments_paid_at', 'finance_cursor_payments', ['paid_at'])

    op.create_table(
        'finance_day_logs',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('org_id', sa.String(length=100), nullable=False),
        sa.Column('day', sa.Date(), nullable=False),
        sa.Column('beget_balance', sa.Float(), nullable=True),
        sa.Column('beget_month', sa.Float(), nullable=False),
        sa.Column('regru_balance', sa.Float(), nullable=True),
        sa.Column('regru_unpaid', sa.Float(), nullable=False),
        sa.Column('cursor_month', sa.Float(), nullable=False),
        sa.Column('total_month', sa.Float(), nullable=False),
        sa.Column('source', sa.String(length=50), nullable=False),
        sa.Column('error', sa.Text(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('org_id', 'day', name='uq_finance_day_logs_org_day'),
    )

    op.create_index('ix_finance_day_logs_day', 'finance_day_logs', ['day'])
    op.create_index('ix_finance_day_logs_org_id', 'finance_day_logs', ['org_id'])

    op.create_table(
        'integration_snapshots',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('provider', sa.String(length=50), nullable=False),
        sa.Column('fetched_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('payload', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('error', sa.Text(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('provider'),
    )

    op.create_table(
        'mailing_lists',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('org_id', sa.String(length=100), nullable=False),
        sa.Column('name', sa.String(length=255), nullable=False),
        sa.Column('description', sa.Text(), nullable=False),
        sa.Column('created_by', sa.UUID(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.Column('deleted_at', sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint('id'),
    )

    op.create_index('ix_mailing_lists_org_id', 'mailing_lists', ['org_id'])

    op.create_table(
        'org_settings',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('org_id', sa.String(length=100), nullable=False),
        sa.Column('key', sa.String(length=100), nullable=False),
        sa.Column('value', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.Column('updated_by', sa.UUID(), nullable=True),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('org_id', 'key', name='uq_org_settings_org_key'),
    )

    op.create_index('ix_org_settings_key', 'org_settings', ['key'])
    op.create_index('ix_org_settings_org_id', 'org_settings', ['org_id'])

    op.create_table(
        'partner_lead_events',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('org_id', sa.String(length=100), nullable=False),
        sa.Column('external_id', sa.String(length=255), nullable=False),
        sa.Column('city', sa.String(length=255), nullable=False),
        sa.Column('title', sa.String(length=500), nullable=False),
        sa.Column('company', sa.String(length=500), nullable=False),
        sa.Column('status', sa.String(length=50), nullable=False),
        sa.Column('dry_run', sa.Boolean(), nullable=False),
        sa.Column('deal_id', sa.String(length=64), nullable=True),
        sa.Column('deal_url', sa.String(length=500), nullable=True),
        sa.Column('detail', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.PrimaryKeyConstraint('id'),
    )

    op.create_index('ix_partner_lead_events_created_at', 'partner_lead_events', ['created_at'])
    op.create_index('ix_partner_lead_events_external_id', 'partner_lead_events', ['external_id'])
    op.create_index('ix_partner_lead_events_org_id', 'partner_lead_events', ['org_id'])

    op.create_table(
        'platform_sites',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('org_id', sa.String(length=100), nullable=False),
        sa.Column('site_key', sa.String(length=63), nullable=False),
        sa.Column('name', sa.String(length=255), nullable=False),
        sa.Column('origins', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('active', sa.Boolean(), nullable=False),
        sa.Column('registry_version', sa.Integer(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('org_id', 'site_key', name='uq_platform_sites_org_site_key'),
    )

    op.create_index('ix_platform_sites_org_id', 'platform_sites', ['org_id'])

    op.create_table(
        'projects',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('name', sa.String(length=255), nullable=False),
        sa.Column('kind', sa.String(length=50), nullable=False),
        sa.Column('scope', sa.String(length=50), nullable=False),
        sa.Column('status', sa.String(length=50), nullable=False),
        sa.Column('summary', sa.Text(), nullable=False),
        sa.Column('purpose', sa.Text(), nullable=False),
        sa.Column('notes', sa.Text(), nullable=False),
        sa.Column('manager', sa.String(length=255), nullable=False),
        sa.Column('executor', sa.String(length=255), nullable=False),
        sa.Column('repo_url', sa.String(length=500), nullable=False),
        sa.Column('chat_url', sa.String(length=500), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.Column('deleted_at', sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint('id'),
    )

    op.create_table(
        'tags',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('name', sa.String(length=100), nullable=False),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('name'),
    )

    op.create_table(
        'users',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('email', sa.String(length=255), nullable=False),
        sa.Column('password_hash', sa.String(length=255), nullable=False),
        sa.Column('name', sa.String(length=255), nullable=False),
        sa.Column('last_name', sa.String(length=100), nullable=False),
        sa.Column('first_name', sa.String(length=100), nullable=False),
        sa.Column('middle_name', sa.String(length=100), nullable=False),
        sa.Column('phone', sa.String(length=64), nullable=False),
        sa.Column('phone_ext', sa.String(length=32), nullable=False),
        sa.Column('role', sa.String(length=50), nullable=False),
        sa.Column('org_id', sa.String(length=100), nullable=False),
        sa.Column('modules', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('bitrix_id', sa.String(length=64), nullable=True),
        sa.Column('saby_id', sa.String(length=64), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.Column('deleted_at', sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('email'),
    )

    op.create_table(
        'deals',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('org_id', sa.String(length=100), nullable=False),
        sa.Column('title', sa.String(length=255), nullable=False),
        sa.Column('client', sa.String(length=255), nullable=False),
        sa.Column('amount', sa.Float(), nullable=False),
        sa.Column('stage', sa.String(length=50), nullable=False),
        sa.Column('owner_id', sa.UUID(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.Column('deleted_at', sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(['owner_id'], ['users.id']),
        sa.PrimaryKeyConstraint('id'),
    )

    op.create_index('ix_deals_org_id', 'deals', ['org_id'])
    op.create_index('ix_deals_owner_id', 'deals', ['owner_id'])
    op.create_index('ix_deals_stage', 'deals', ['stage'])

    op.create_table(
        'files',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('original_name', sa.String(length=255), nullable=False),
        sa.Column('stored_name', sa.String(length=300), nullable=False),
        sa.Column('mime_type', sa.String(length=255), nullable=False),
        sa.Column('size', sa.Integer(), nullable=False),
        sa.Column('sha256', sa.String(length=64), nullable=False),
        sa.Column('uploaded_by', sa.UUID(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.Column('deleted_at', sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(['uploaded_by'], ['users.id']),
        sa.PrimaryKeyConstraint('id'),
    )

    op.create_table(
        'mailing_campaigns',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('org_id', sa.String(length=100), nullable=False),
        sa.Column('list_id', sa.UUID(), nullable=False),
        sa.Column('name', sa.String(length=255), nullable=False),
        sa.Column('subject', sa.String(length=500), nullable=False),
        sa.Column('body_html', sa.Text(), nullable=False),
        sa.Column('body_text', sa.Text(), nullable=False),
        sa.Column('status', sa.String(length=50), nullable=False),
        sa.Column('consent_confirmed', sa.Boolean(), nullable=False),
        sa.Column('created_by', sa.UUID(), nullable=True),
        sa.Column('started_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('finished_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('stats', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.ForeignKeyConstraint(['list_id'], ['mailing_lists.id']),
        sa.PrimaryKeyConstraint('id'),
    )

    op.create_index('ix_mailing_campaigns_list_id', 'mailing_campaigns', ['list_id'])
    op.create_index('ix_mailing_campaigns_org_id', 'mailing_campaigns', ['org_id'])
    op.create_index('ix_mailing_campaigns_status', 'mailing_campaigns', ['status'])

    op.create_table(
        'mailing_recipients',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('list_id', sa.UUID(), nullable=False),
        sa.Column('email', sa.String(length=255), nullable=False),
        sa.Column('name', sa.String(length=255), nullable=False),
        sa.Column('tags', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('source', sa.String(length=50), nullable=False),
        sa.Column('status', sa.String(length=50), nullable=False),
        sa.Column('unsubscribe_token', sa.String(length=64), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.Column('unsubscribed_at', sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(['list_id'], ['mailing_lists.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('list_id', 'email', name='uq_mailing_recipient_list_email'),
    )

    op.create_index('ix_mailing_recipients_email', 'mailing_recipients', ['email'])
    op.create_index('ix_mailing_recipients_list_id', 'mailing_recipients', ['list_id'])
    op.create_index('ix_mailing_recipients_unsubscribe_token', 'mailing_recipients', ['unsubscribe_token'], unique=True)

    op.create_table(
        'notifications',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('org_id', sa.String(length=100), nullable=False),
        sa.Column('user_id', sa.UUID(), nullable=False),
        sa.Column('title', sa.String(length=255), nullable=True),
        sa.Column('body', sa.Text(), nullable=False),
        sa.Column('priority', sa.String(length=20), nullable=False),
        sa.Column('source', sa.String(length=100), nullable=True),
        sa.Column('tags', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('channels', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('entity_namespace', sa.String(length=100), nullable=True),
        sa.Column('entity_type', sa.String(length=100), nullable=True),
        sa.Column('entity_id', sa.String(length=255), nullable=True),
        sa.Column('entity_url', sa.String(length=500), nullable=True),
        sa.Column('idempotency_key', sa.String(length=255), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.Column('read_at', sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(['user_id'], ['users.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('idempotency_key'),
    )

    op.create_table(
        'project_board_links',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('project_id', sa.UUID(), nullable=False),
        sa.Column('board_project_id', sa.String(length=64), nullable=False),
        sa.Column('board_project_title', sa.String(length=255), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.Column('deleted_at', sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(['project_id'], ['projects.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('project_id', 'board_project_id', name='uq_project_board_link'),
    )

    op.create_index('ix_project_board_links_board_project_id', 'project_board_links', ['board_project_id'])
    op.create_index('ix_project_board_links_project_id', 'project_board_links', ['project_id'])

    op.create_table(
        'resources',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('counterparty_id', sa.UUID(), nullable=True),
        sa.Column('project_id', sa.UUID(), nullable=True),
        sa.Column('name', sa.String(length=255), nullable=False),
        sa.Column('type', sa.String(length=50), nullable=False),
        sa.Column('url', sa.String(length=500), nullable=False),
        sa.Column('summary', sa.Text(), nullable=False),
        sa.Column('purpose', sa.Text(), nullable=False),
        sa.Column('notes', sa.Text(), nullable=False),
        sa.Column('is_ours', sa.Boolean(), nullable=False),
        sa.Column('stack_order', sa.Integer(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.Column('deleted_at', sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(['project_id'], ['projects.id']),
        sa.ForeignKeyConstraint(['counterparty_id'], ['counterparties.id']),
        sa.PrimaryKeyConstraint('id'),
    )

    op.create_table(
        'accesses',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('resource_id', sa.UUID(), nullable=False),
        sa.Column('label', sa.String(length=255), nullable=False),
        sa.Column('login', sa.String(length=255), nullable=False),
        sa.Column('secret_encrypted', sa.Text(), nullable=False),
        sa.Column('url', sa.String(length=500), nullable=False),
        sa.Column('instructions', sa.Text(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.Column('deleted_at', sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(['resource_id'], ['resources.id']),
        sa.PrimaryKeyConstraint('id'),
    )

    op.create_table(
        'file_links',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('file_id', sa.UUID(), nullable=False),
        sa.Column('entity_type', sa.String(length=50), nullable=False),
        sa.Column('entity_id', sa.UUID(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.Column('deleted_at', sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(['file_id'], ['files.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('file_id', 'entity_type', 'entity_id', name='uq_file_link_edge'),
    )

    op.create_index('ix_file_links_entity_id', 'file_links', ['entity_id'])
    op.create_index('ix_file_links_entity_type', 'file_links', ['entity_type'])
    op.create_index('ix_file_links_file_id', 'file_links', ['file_id'])

    op.create_table(
        'mailing_send_logs',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('campaign_id', sa.UUID(), nullable=False),
        sa.Column('recipient_id', sa.UUID(), nullable=True),
        sa.Column('email', sa.String(length=255), nullable=False),
        sa.Column('status', sa.String(length=50), nullable=False),
        sa.Column('error', sa.Text(), nullable=False),
        sa.Column('sent_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.ForeignKeyConstraint(['campaign_id'], ['mailing_campaigns.id']),
        sa.ForeignKeyConstraint(['recipient_id'], ['mailing_recipients.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('campaign_id', 'email', name='uq_mailing_send_log_campaign_email'),
    )

    op.create_index('ix_mailing_send_logs_campaign_id', 'mailing_send_logs', ['campaign_id'])
    op.create_index('ix_mailing_send_logs_email', 'mailing_send_logs', ['email'])
    op.create_index('ix_mailing_send_logs_status', 'mailing_send_logs', ['status'])

    op.create_table(
        'notification_deliveries',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('notification_id', sa.UUID(), nullable=False),
        sa.Column('channel', sa.String(length=50), nullable=False),
        sa.Column('status', sa.String(length=50), nullable=False),
        sa.Column('external_id', sa.String(length=255), nullable=True),
        sa.Column('error', sa.Text(), nullable=True),
        sa.Column('attempted_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.ForeignKeyConstraint(['notification_id'], ['notifications.id']),
        sa.PrimaryKeyConstraint('id'),
    )

    op.create_table(
        'resource_links',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('resource_id', sa.UUID(), nullable=False),
        sa.Column('counterparty_id', sa.UUID(), nullable=True),
        sa.Column('target_resource_id', sa.UUID(), nullable=True),
        sa.Column('role', sa.String(length=50), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.Column('deleted_at', sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(['target_resource_id'], ['resources.id']),
        sa.ForeignKeyConstraint(['resource_id'], ['resources.id']),
        sa.ForeignKeyConstraint(['counterparty_id'], ['counterparties.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('resource_id', 'role', 'counterparty_id', 'target_resource_id', name='uq_resource_link_edge'),
    )

    op.create_table(
        'resource_tags',
        sa.Column('resource_id', sa.UUID(), nullable=False),
        sa.Column('tag_id', sa.UUID(), nullable=False),
        sa.ForeignKeyConstraint(['resource_id'], ['resources.id']),
        sa.ForeignKeyConstraint(['tag_id'], ['tags.id']),
        sa.PrimaryKeyConstraint('resource_id', 'tag_id'),
    )


def downgrade() -> None:
    op.drop_table('resource_tags')
    op.drop_table('resource_links')
    op.drop_table('notification_deliveries')
    op.drop_index('ix_mailing_send_logs_status', table_name='mailing_send_logs')
    op.drop_index('ix_mailing_send_logs_email', table_name='mailing_send_logs')
    op.drop_index('ix_mailing_send_logs_campaign_id', table_name='mailing_send_logs')
    op.drop_table('mailing_send_logs')
    op.drop_index('ix_file_links_file_id', table_name='file_links')
    op.drop_index('ix_file_links_entity_type', table_name='file_links')
    op.drop_index('ix_file_links_entity_id', table_name='file_links')
    op.drop_table('file_links')
    op.drop_table('accesses')
    op.drop_table('resources')
    op.drop_index('ix_project_board_links_project_id', table_name='project_board_links')
    op.drop_index('ix_project_board_links_board_project_id', table_name='project_board_links')
    op.drop_table('project_board_links')
    op.drop_table('notifications')
    op.drop_index('ix_mailing_recipients_unsubscribe_token', table_name='mailing_recipients')
    op.drop_index('ix_mailing_recipients_list_id', table_name='mailing_recipients')
    op.drop_index('ix_mailing_recipients_email', table_name='mailing_recipients')
    op.drop_table('mailing_recipients')
    op.drop_index('ix_mailing_campaigns_status', table_name='mailing_campaigns')
    op.drop_index('ix_mailing_campaigns_org_id', table_name='mailing_campaigns')
    op.drop_index('ix_mailing_campaigns_list_id', table_name='mailing_campaigns')
    op.drop_table('mailing_campaigns')
    op.drop_table('files')
    op.drop_index('ix_deals_stage', table_name='deals')
    op.drop_index('ix_deals_owner_id', table_name='deals')
    op.drop_index('ix_deals_org_id', table_name='deals')
    op.drop_table('deals')
    op.drop_table('users')
    op.drop_table('tags')
    op.drop_table('projects')
    op.drop_index('ix_platform_sites_org_id', table_name='platform_sites')
    op.drop_table('platform_sites')
    op.drop_index('ix_partner_lead_events_org_id', table_name='partner_lead_events')
    op.drop_index('ix_partner_lead_events_external_id', table_name='partner_lead_events')
    op.drop_index('ix_partner_lead_events_created_at', table_name='partner_lead_events')
    op.drop_table('partner_lead_events')
    op.drop_index('ix_org_settings_org_id', table_name='org_settings')
    op.drop_index('ix_org_settings_key', table_name='org_settings')
    op.drop_table('org_settings')
    op.drop_index('ix_mailing_lists_org_id', table_name='mailing_lists')
    op.drop_table('mailing_lists')
    op.drop_table('integration_snapshots')
    op.drop_index('ix_finance_day_logs_org_id', table_name='finance_day_logs')
    op.drop_index('ix_finance_day_logs_day', table_name='finance_day_logs')
    op.drop_table('finance_day_logs')
    op.drop_index('ix_finance_cursor_payments_paid_at', table_name='finance_cursor_payments')
    op.drop_index('ix_finance_cursor_payments_org_id', table_name='finance_cursor_payments')
    op.drop_table('finance_cursor_payments')
    op.drop_table('counterparties')
    op.drop_index('ix_audit_events_org_id', table_name='audit_events')
    op.drop_index('ix_audit_events_entity_type', table_name='audit_events')
    op.drop_index('ix_audit_events_entity_id', table_name='audit_events')
    op.drop_index('ix_audit_events_created_at', table_name='audit_events')
    op.drop_index('ix_audit_events_actor_id', table_name='audit_events')
    op.drop_index('ix_audit_events_action', table_name='audit_events')
    op.drop_table('audit_events')
