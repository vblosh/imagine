# Trust boundaries and security review

Imagine serves a personal catalog from a machine that can read media and, for explicit operations, alter files. Treat access to the server as access to private library information. A browser running on the same machine is only one possible client.

## Current behavior

| Boundary | What the implementation establishes |
| --- | --- |
| Listener | The [CLI](../../apps/imagine_cli.cpp) defaults to `0.0.0.0`. The [server](../../src/server/web_server.cpp) warns when that address is used without a token and continues starting. A displayed localhost URL does not restrict the listener. |
| API token | [checkAuth](../../src/server/api_router.cpp) allows access when no token is configured. Protected handlers accept a bearer token, an API key header or the legacy query parameter. The check is invoked by handlers. [Server tests](../../tests/server_test.cpp) demonstrate that media listings and stats remain readable with a token configured. |
| Browser origins | [Allowed origin](../../include/imagine/server/api_router.hpp) defaults to `*`. The [router](../../src/server/api_router.cpp) sets CORS response headers and handles preflight. Those headers govern browser access to responses. They do not authenticate callers. |
| Files | [Static serving](../../src/server/web_server.cpp) canonicalizes the web root and requested paths. Catalog media uses separate [recorded-path resolution](../../src/core/catalog.cpp). A static-root check cannot authorize a catalog mutation. |
| External data | [Place lookup](../offline-reverse-geocoding.md) uses local data. [OpenStreetMap tiles](../../web/map-view.js) involve requests for the viewed map area. A tile request can reveal the approximate area being viewed. |

## Recommended deployment

For use on one machine, set `IMAGINE_HOST=127.0.0.1` or pass `--host 127.0.0.1` to `serve`. Check command-line overrides. Restrict `IMAGINE_ALLOWED_ORIGIN` to the intended browser origin and configure `IMAGINE_API_TOKEN` for protected operations. Verify the intended client can send credentials before relying on that configuration.

For remote use, restrict network access and provide authenticated, encrypted access covering reads as well as writes. The built-in mutation token alone leaves private reads exposed. Prefer authorization headers. URLs containing credentials can land in history, logs and copied links. See the [environment reference](../../README.md#environment-variables-reference).

## Review rules for changes

These are recommendations for contributors. Verify each route individually.

1. **Classify the data.** Include original bytes, thumbnails, names, local paths, EXIF, GPS, face embeddings and derived search results. Minimize response fields and avoid logging credentials or private payloads. Use the router's request ID for correlation.
2. **Check authority before side effects.** Apply the existing token check to new mutations. Review sensitive reads separately. Validate object types, positive IDs, batch limits and requested scope before starting work. See the [duplicate routes](../../src/server/api_router.cpp).
3. **Resolve paths in the correct domain.** For static content, verify the resolved target stays under its root. For originals, resolve the catalog record and check shared references and reviewed content before removal. Reuse [Catalog::removeMedia](../../src/core/catalog.cpp) for coordinated deletion.
4. **Protect concurrent decisions.** Carry the revision or reviewed hash available for that operation. On conflict, refresh and ask for review. See [face revisions](../face-analysis-api.md) and [duplicate review](deduplicate.md).
5. **Test both permission outcomes.** Follow [server tests](../../tests/server_test.cpp) for allowed and denied requests, path containment and malformed inputs. Assert rejected operations leave the catalog and files unchanged. Use disposable fixtures as described in [testing](testing.md).
