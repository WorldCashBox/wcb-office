from app.config import settings

MCP_PATH = "/api/v1/mcp"
OAUTH_PATH = "/api/v1/mcp-oauth"
RESOURCE_METADATA_PATH = f"/.well-known/oauth-protected-resource{MCP_PATH}"
SERVER_METADATA_PATH = f"/.well-known/oauth-authorization-server{OAUTH_PATH}"


def resource_url() -> str:
    return settings.issuer + MCP_PATH


def oauth_issuer() -> str:
    return settings.issuer + OAUTH_PATH
