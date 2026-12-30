# File import, export and attachment acceptance

Status: design and client qualification pending. No file workflow becomes
implemented merely because its metadata can be read. Keep these operations in
the coverage matrix with their module, permission and outstanding adapter/test.

## Client contract checked on 30 December 2026

ChatGPT documents optional file-input helpers and the `openai/fileParams` tool
metadata. A declared top-level file object needs the `download_url` and `file_id`
properties and may supply `mime_type` and `file_name`; all four properties must
appear in its schema. The file library is optional. [OpenAI reference](https://developers.openai.com/plugins/reference#file-apis).

The OpenAI MCP extensions support table separately lists file resources and local
file opening as Desktop features, rather than Web/iOS/Android features. This does
not establish the behaviour of ChatGPT's separate file-input helpers. Qualify the
actual client/version and each interface independently. [Extension specification](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#platform-support).

## Implementation path

1. Add a dedicated, authenticated staging tool with a top-level file parameter.
   Do not assume the existing generic capability tool's nested `input` will
   receive client file binding. Staging returns an opaque reference and verified
   filename, media type, byte count and SHA-256, with no business import or send.
2. Bind staging to the current grant, actor, company and expiration. Reuse private
   application storage, encryption and file validation. Never publish customer
   files or solve client incompatibility with a public tunnel.
3. Fetch only supported provider file references through a constrained transfer
   adapter. Verify real client hosts before configuring their allowlist in Control
   Panel. Deny private/network-local destinations, unsafe redirects, credential
   forwarding and unbounded streams. Treat filename, MIME metadata and file
   contents as untrusted; independently check size, content, extension and digest.
4. Give each existing import/upload workflow a compiled binding and its current
   authorization and module validation. A read-only parse/validation preview must
   identify row changes, collisions and partial-failure semantics before human
   approval. Execution binds the exact staged digest and approved choices, then
   uses the normal application service, idempotency and audit/recovery policy.
5. Add a bounded binary read adapter for each eligible download/export route.
   Keep the route compiled, retain product/row/column scope, and honour the user's
   selected filters and export format. Do not expose an arbitrary URL proxy or
   replace an existing permission check with possession of an opaque identifier.
6. Deliver exports through an authenticated client-supported resource or a normal
   user-session download. Describe a text/JSON result as data, not a downloadable
   file. Recheck access and expiry when reading an artifact; do not expose bearer
   tokens, signed credential-bearing links or host filesystem paths to the model.
7. Configure operational transfer quotas and retention through Control Panel.
   Cleanup may expire staging but must not replay uncertain imports, uploads or
   provider sends. Retain the relevant operation and audit evidence.

## Required verification

Use disposable local fixtures for allowed and denied roles, product/company
boundaries, malicious URLs/redirects, incorrect MIME and digest, oversized and
truncated streams, expired/revoked references, concurrent imports, source changes,
duplicate submissions and ambiguous outcomes. Test module-specific rollback or
partial completion honestly. Then verify actual ChatGPT upload/download behaviour
on the intended surfaces. Screenshots of a connection or a schema scan alone are
not import/export acceptance.
