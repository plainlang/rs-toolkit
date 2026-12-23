---
description: Worked BAD to GOOD examples of concise integration specs, where over-precision and obvious edge cases dominate
---

# Worked examples of concise integration specs

`concise-specs.md` is the rule and `concise-specs-examples.md` is the general example bank. Both are in the `rules/` of the `load-plain-reference` skill, like every other rule file named here without a path, except `integrations.md`, which is next to this file. This file covers integration specs only, because they fail differently.

The case integration work invites most, one operation split over several specs, is general: see *One operation fragmented into several specs* in `concise-specs-examples.md`.

An integration is technically demanding, the provider's contract is large, and the author has the provider's documentation open while writing. The result is a spec that is *too precise*: status codes, field lists, retry arithmetic, and every edge case the API can produce, written out as prose bullets. It reads as rigorous and is unreviewable.

Conciseness here is almost never about covering less. `integrations.md` makes edge-case coverage a hard floor — auth, environments, versioning, pagination, rate limits, the error model, retries, idempotency, webhooks, data mapping, compliance, observability. Every one of those must be covered. The lever is **where** the coverage lives:

- **Shapes and enumerations go to `resources/`** — schemas, error maps, retry policy, rate-limit headers. A spec bullet links to the file; it never restates its contents.
- **The spec keeps behavior** — what the integration does with the shape, and what a caller observes.
- **Mechanism goes to `***implementation reqs***`** — retry logic, exception hierarchies, token caching, connection handling. Integration precision is mostly HOW, and `impl-reqs.md` owns HOW. `***functional specs***` keeps only what a caller can observe.

That last lever is easy to miss, so several examples below move a bullet between sections rather than shortening it. A fact in the wrong section is worse than a verbose one: the regeneration engine reads each concept only from its owning section, so a misplaced fact is silently ignored.

Applied consistently, a spec gets shorter as coverage goes *up*, because each new corner case adds a line to a resource file rather than a paragraph to the spec.

The BAD blocks intentionally demonstrate the mistakes they name, including invalid syntax. Copy only from GOOD blocks.

## Status codes and error categories enumerated inline

BAD:

```plain
***definitions***

- :ProviderApi: is the REST surface of the provider, defined by [resources/provider.openapi.yaml](resources/provider.openapi.yaml).

***functional specs***

# retry-transient-errors
:ProviderClient: retries the request when :ProviderApi: returns 408, 425, 429, 500, 502, 503, or 504, and also on connection errors, DNS failures, socket timeouts, TLS handshake failures, and connection resets.

# no-retry-permanent-errors
:ProviderClient: does not retry on 400, 401, 403, 404, 405, 409, 410, 415, or 422, and raises immediately.

# retry-on-429
On 429, :ProviderClient: waits and tries again, unless the retry budget is exhausted.
```

GOOD:

```plain
***definitions***

- :ProviderApi: is the REST surface of the provider, defined by [resources/provider.openapi.yaml](resources/provider.openapi.yaml).

***implementation reqs***

- :ProviderClient: classifies every failure of :ProviderApi: through [resources/error-map.yaml](resources/error-map.yaml) and retries the transient ones under [resources/retry-policy.yaml](resources/retry-policy.yaml).
```

The status-code lists move into `error-map.yaml`, which the regeneration engine already reads to generate the exception hierarchy and the transient predicate. Coverage is unchanged and the classification now has one source of truth instead of two that can disagree — see *Transient vs. permanent exception classification* in `integrations.md`.

Note the section too. Classifying and retrying is mechanism, so it is an implementation req; what belongs in `***functional specs***` is only the part a caller observes — which exception each error category surfaces as.

## Restating a schema the resource already carries

BAD:

```plain
***definitions***

- :ProviderApi: is the REST surface of the provider, defined by [resources/provider.openapi.yaml](resources/provider.openapi.yaml).

- :Customer: is a customer record returned by :ProviderApi:. It has an `id` (string), an `email` (string), a `created_at` (ISO 8601 timestamp), a `status` (one of `active`, `pending`, `churned`), an optional `phone` (string or null), and a `metadata` object of string keys to string values.
```

GOOD:

```plain
***definitions***

- :ProviderApi: is the REST surface of the provider, defined by [resources/provider.openapi.yaml](resources/provider.openapi.yaml).

- :Customer: is a :ProviderApi: record, defined by [resources/provider.openapi.yaml](resources/provider.openapi.yaml) under `components.schemas.Customer`.
```

Field lists rot the moment the provider adds a field, and the regeneration engine generates types from the schema, not from the sentence. Keep in the definition only what the schema cannot say — a stability or uniqueness guarantee, a unit, a lifecycle rule.

## Specifying the provider instead of the integration

BAD:

```plain
***definitions***

- :ProviderApi: is the REST surface of the provider, defined by [resources/provider.openapi.yaml](resources/provider.openapi.yaml).

- :Customer: is a :ProviderApi: record, at `components.schemas.Customer`.

***functional specs***

# provider-success-response
:ProviderApi: returns `200` with a JSON body when a request succeeds.

# provider-not-found
:ProviderApi: returns `404` when the requested :Customer: does not exist.

# provider-rate-limit
:ProviderApi: rate-limits clients and includes the remaining quota in the response headers.

# provider-auth-header
:ProviderApi: requires the `Authorization` header on every request.
```

GOOD:

```plain
***definitions***

- :ProviderApi: is the REST surface of the provider, defined by [resources/provider.openapi.yaml](resources/provider.openapi.yaml).

- :ProviderClient: is the component every call to :ProviderApi: goes through.

- :Customer: is a :ProviderApi: record, at `components.schemas.Customer`.

- :CustomerId: identifies a :Customer: and is stable across updates.

- :CustomerNotFoundError: is raised when :ProviderApi: has no :Customer: for a :CustomerId:.

***implementation reqs***

- :ProviderClient: authenticates to :ProviderApi: with the credential in the environment variable `PROVIDER_API_KEY`.

- :ProviderClient: raises :CustomerNotFoundError: when :ProviderApi: has no :Customer: for the requested :CustomerId:.

***functional specs***

# fetch-customer
:ProviderClient: fetches a :Customer: from :ProviderApi: by :CustomerId:.
```

Every BAD bullet is true, and none of them is deleted — they are moved. The success shape, the `404`, and the `Authorization` requirement are what an OpenAPI file exists to state; the rate-limit model has its own conventional files. Provider behavior with no machine-readable home goes in `resources/<provider>-notes.md`. `integrations.md` carries the full artifact table.

What stays in the sections is only what gets built. A bullet stating provider behavior produces nothing when regenerated — the regeneration engine cannot build the provider, and no conformance test can assert a sentence that makes no claim about the integration. State instead what the integration does when the provider behaves that way.

Note where the links hang: both artifacts attach to the :ProviderApi: concept, and everything else references the token. `linked-resources.md` requires each resource to be linked from exactly one place, so a second spec needing the contract cannot introduce a second, divergent reference to it.

## The auth flow narrated step by step

BAD:

```plain
***functional specs***

# obtain-token
:ProviderAuth: first reads the client id and the client secret, then builds a form-encoded body containing `grant_type=client_credentials`, the client id, and the client secret, then posts that body to the token endpoint, then parses the JSON response, then extracts the `access_token` and the `expires_in` fields, then stores the token in memory together with the moment it expires, and then attaches it to subsequent requests as a bearer token.

# refresh-token
Before each request, :ProviderAuth: compares the current time to the stored expiry and, if the token has expired or is about to expire, repeats the whole procedure described above to obtain a new token.
```

GOOD:

```plain
***definitions***

- :ProviderApi: is the REST surface of the provider, defined by [resources/provider.openapi.yaml](resources/provider.openapi.yaml).

- :ProviderClient: is the component every call to :ProviderApi: goes through.

- :AccessToken: is the bearer credential :ProviderApi: accepts.

- :AuthTokenManager: manages the lifecycle of all :AccessToken:

***implementation reqs***

- :ProviderAuth: obtains an :AccessToken: by the grant in [resources/provider.openapi.yaml](resources/provider.openapi.yaml) under `components.securitySchemes.oauth2`.

- :ProviderAuth: reads `PROVIDER_CLIENT_ID` and `PROVIDER_CLIENT_SECRET` from the environment.

- :AuthTokenManager: refreshes an :AccessToken: 60 seconds before it expires, and once on a `401` from :ProviderApi:.

- Concurrent requests finding the :AccessToken: expired cause one refresh.

- :ProviderClient: uses :AuthTokenManager: to cache and refresh :AccessToken:.
```

The grant type, endpoint, body encoding, and response fields are in the security scheme. What
survives is the policy the scheme does not describe: the env-var names, the refresh margin, the
retry-once-on-401 rule, and the concurrency behavior.

Almost all of it is implementation reqs — acquisition, caching, and refresh are machinery a caller never sees. Not all of it, though, and the rewrite has to name a component to say the rest. :ProviderAuth: performs the grant and has no observable surface; :AuthTokenManager: is what consumes it and hands tokens to :ProviderClient:, so it is the concept a functional spec can take as its subject. Without that consumer the section is left with a subject-less bullet, which `func-specs.md` rules out — and that one spec is the only line here a live conformance test can assert.

## Per-endpoint test reqs

BAD:

```plain
***definitions***

- :ProviderApi: is the REST surface of the provider, defined by [resources/provider.openapi.yaml](resources/provider.openapi.yaml).

***test reqs***

- :ConformanceTests: for the customer list endpoint run against the live :ProviderApi: sandbox.

- :ConformanceTests: for the customer retrieval endpoint run against the live :ProviderApi: sandbox.

- :ConformanceTests: for the invoice list endpoint run against the live :ProviderApi: sandbox.

- :ConformanceTests: for the webhook endpoint run against the live :ProviderApi: sandbox.

- :ConformanceTests: for the customer list endpoint use the credentials from the environment.

- :ConformanceTests: for the invoice list endpoint use the credentials from the environment.
```

GOOD:

```plain
***definitions***

- :ProviderApi: is the REST surface of the provider, defined by [resources/provider.openapi.yaml](resources/provider.openapi.yaml).

***test reqs***

- :ConformanceTests: run against the live :ProviderApi: sandbox — no recorded fixtures and no mocking of provider calls.
  - Credentials come from `PROVIDER_CLIENT_ID` and `PROVIDER_CLIENT_SECRET` in the environment.
  - The `429` and forced-`5xx` paths mock that endpoint alone; every other path is live.

- :ConformanceTests: are executed via the run script [test_scripts/run_conformance_tests_python.sh](test_scripts/run_conformance_tests_python.sh).
```

A policy that holds for every endpoint is stated once. Enumerate an endpoint only where it departs
from the policy — here, the two paths that cannot be exercised live safely, which
`integrations.md` requires to be documented explicitly.
