# OAuth 2.0 Handshake

The Authorization Code flow — the standard server-side OAuth 2.0 exchange between a user, a client application, an authorization server, and a resource server.

<AgentDiagram
  title="OAuth 2.0 Authorization Code Flow"
  direction="LR"
  nodes={[
    { id: "user", label: "User", type: "input",
      description: "Resource owner in the browser",
      attributes: { role: "Resource Owner #active" } },
    { id: "client", label: "Client App",
      description: "Your application requesting access on behalf of the user",
      attributes: { client_id: "abc123 #required", redirect_uri: "/callback #required", client_secret: "stored #required" } },
    { id: "authz", label: "Authorization Server",
      description: "Issues authorization codes and access tokens",
      attributes: { endpoint: "/authorize", token_endpoint: "/token", scopes: "read, write #optional" } },
    { id: "resource", label: "Resource Server", type: "output",
      description: "Hosts the protected API",
      attributes: { api: "/v1/data", validates: "Bearer token #required" } },
  ]}
  edges={[
    { from: "user", to: "client", label: "1. Click 'Log in'" },
    { from: "client", to: "authz", label: "2. Redirect with client_id + scopes" },
    { from: "authz", to: "user", label: "3. Prompt login + consent" },
    { from: "user", to: "authz", label: "4. Approve", animated: true },
    { from: "authz", to: "client", label: "5. Redirect with auth code" },
    { from: "client", to: "authz", label: "6. Exchange code + secret", animated: true },
    { from: "authz", to: "client", label: "7. Access token + refresh token" },
    { from: "client", to: "resource", label: "8. Request + Bearer token", animated: true },
    { from: "resource", to: "client", label: "9. Protected data" },
  ]}
/>

## Step-by-step

1. **Initiate** — user clicks "Log in" in the client app.
2. **Authorize request** — client redirects the browser to the authorization server's `/authorize` endpoint with its `client_id`, requested scopes, and `redirect_uri`.
3. **User auth** — the authorization server prompts the user to log in and consent to the requested scopes.
4. **Consent** — user approves.
5. **Auth code** — authorization server redirects the browser back to the client's `redirect_uri` with a short-lived authorization code.
6. **Token exchange** — client POSTs the code plus its `client_secret` to the `/token` endpoint (server-to-server).
7. **Tokens issued** — authorization server returns an access token (and optionally a refresh token).
8. **API call** — client calls the resource server's API with `Authorization: Bearer <access_token>`.
9. **Response** — resource server validates the token and returns the protected data.

<Callout type="info" title="Why the code exchange?">
  The authorization code is passed through the browser (exposed). The access token is not — it's exchanged server-to-server using the `client_secret`, which never leaves the backend.
</Callout>

<Callout type="warning" title="PKCE for public clients">
  Mobile and SPA clients can't keep a `client_secret` safe. They use **PKCE** — sending a hashed code verifier in step 2 and the plaintext verifier in step 6 — to bind the code exchange to the original request.
</Callout>
