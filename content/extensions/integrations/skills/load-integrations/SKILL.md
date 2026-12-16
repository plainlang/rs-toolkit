---
name: load-integrations
description: >-
  Loads the ***plain authoring rules for REST API integration specs: a module
  whose main job is to call a third-party or internal REST API, or to receive
  its webhooks, embedded in a host codebase or standalone. Not for a module
  that calls an API as a side detail, and not for gRPC, GraphQL, SOAP or
  message brokers. Use when authoring, editing, or reviewing an integration
  spec or its test scripts.
---

# Load the ***plain integration rules

**Load the rules first.** Before you read, edit, or write any `.plain` file, invoke the `load-plain-reference` skill and read the rule files it routes you to. Skip this only if `load-plain-reference` already ran in this conversation.

The rules here add to the rules of `load-plain-reference` and never replace them. Files under
`rules/`, next to this `SKILL.md`, are the source of truth for integration specs. Do not restate
or override them.

## 1. Check the scope

These rules cover synchronous JSON over HTTP and webhook callbacks. If the module only calls an
API as a side detail, or the API is not REST, stop here and continue with the rules of
`load-plain-reference`.

## 2. Load the applicable rules

Do not reread a rule whose full content is already present in the current context. All paths are
relative to this `SKILL.md`.

1. Always read `rules/integrations.md`.
2. Find the integration shape. Embedded: a library or module inside an existing host codebase.
   Standalone: a service, daemon, CLI, scheduled job, or container. If the request or the specs do
   not settle it, ask the user.
3. Read the rule files for the task:

| Task or content | Rule files |
|---|---|
| Embedded integration | `rules/integration-embedded.md` |
| Standalone integration | `rules/integration-standalone.md` |
| Test scripts of an embedded integration | `rules/integration-embedded-testing.md` |
| Drafting or trimming the wording of an integration spec | `rules/concise-specs-integration-examples.md` |

The test scripts of a standalone integration have no rule file here. The `implement-test-scripts`
skill covers them.

## 3. Continue with the task

Return to the invoking skill or user request.
