# GraphQL authentication, authorization and query limits

[Back to the README](../README.md#learning-progress)

This is a reference for the concepts covered in the lessons. It explains what to build and why, with illustrative TypeScript and SQL. **None of the authentication, authorization or cost-enforcement examples below is wired into this application.** They are not complete, integration-tested modules to paste into production.

The current API implements depth limiting, capped pagination and request-scoped DataLoader batching. It has no verified caller, permission checks or query-cost budget. Libraries mentioned below are examples, not additional installed dependencies.

## 1. Authentication: establish a trusted caller

### Why

The server needs to know who made the request before deciding what they may access. A client-supplied user ID or decoded JWT payload is not proof of identity.

The GraphQL flow matches Express authentication, with context replacing `req.user`:

```text
Authorization: Bearer <JWT>
→ verify signature and claims
→ map the verified subject to an application user
→ put that identity in context
→ resolvers and services use context.user
```

### How: verify the token

An identity provider issues the token. The backend verifies it; it does not need to implement password storage just to accept that provider's JWTs. `jose` is a JavaScript JWT signing/verification library, similar in purpose to `jsonwebtoken`; it is not an identity provider or a GraphQL requirement. An existing Express JWT verifier can serve the same role. For example, using `jose`:

```ts
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { GraphQLError } from 'graphql';

type Caller = {
  id: string;
  role: 'member' | 'admin';
};

// Example placeholders: configure these from your trusted provider.
const issuer = 'https://identity.example/';
const audience = 'task-api';
const keys = createRemoteJWKSet(
  new URL('https://identity.example/.well-known/jwks.json')
);

async function authenticate(header: string | undefined): Promise<Caller | null> {
  if (header === undefined) return null;
  const match = /^Bearer (\S+)$/i.exec(header);
  if (!match) {
    throw new GraphQLError('Invalid authorization header', {
      extensions: { code: 'UNAUTHENTICATED' },
    });
  }

  try {
    const { payload } = await jwtVerify(match[1], keys, {
      issuer,
      audience,
      algorithms: ['RS256'],
      requiredClaims: ['sub', 'exp'],
    });
    if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
      throw new Error('Missing subject');
    }
    if (payload.role !== 'member' && payload.role !== 'admin') {
      throw new Error('Unsupported role');
    }
    return { id: payload.sub, role: payload.role };
  } catch {
    throw new GraphQLError('Invalid or expired access token', {
      extensions: { code: 'UNAUTHENTICATED' },
    });
  }
}
```

The key set lives outside the request function so its cache can be reused. Its URL comes from trusted server configuration, never a URL selected by the token. The signing algorithm must match the provider's contract; `RS256` is an example, not a universal requirement. Expiry is required and validated, as are issuer and audience. The role claim's name and format also depend on the provider.

This example assumes one trusted issuer whose `sub` maps directly to your application's user ID. If your provider's subject differs from `users.id`, look up the application user using the verified issuer/subject pair and use that user's ID for database permissions. Decide how disabled or deleted users are handled. Do not blindly grant privileges because an arbitrary verified claim happens to contain a role-like value; agree the claim contract with the trusted issuer.

### How: add the caller to Apollo context

In this project's `src/server.ts`, the context callback currently calls only `createContext(db)`. Conceptually it would become:

```ts
const { url } = await startStandaloneServer(server, {
  context: async ({ req }) => ({
    ...createContext(db),
    user: await authenticate(req.headers.authorization),
  }),
  listen: { port: 4000 },
});
```

You would also add `user: Caller | null` to `GraphQLContext` and update context construction and test fixtures. The existing loaders must remain fresh per request. These snippets assume the existing server/db variables and imports; they are not a second server to run alongside the application.

Here a missing header allows an anonymous context, while a supplied invalid token rejects the request. Protected services must reject anonymous callers. If the entire API requires login, reject missing tokens during context creation instead. With an Express integration, existing JWT middleware can verify the token first and context can receive the trusted `req.user`.

## 2. Authorization: check the action and resource

### Why

A valid token identifies a caller. It does not automatically allow that caller to edit every task. Authorization combines identity with a policy, such as “members may read their projects, editors may update tasks, and admins may manage all projects.” That policy must be chosen before writing checks.

### How: reusable authentication and role guards

These helpers illustrate a proposed `services/authorization.ts`; no such service exists in this repo yet. `Caller` is the verified identity type from the previous section.

```ts
function requireAuthenticated(user: Caller | null): Caller {
  if (!user) {
    throw new GraphQLError('Authentication required', {
      extensions: { code: 'UNAUTHENTICATED' },
    });
  }
  return user;
}

function requireRole(user: Caller | null, requiredRole: Caller['role']): Caller {
  const caller = requireAuthenticated(user);
  if (caller.role !== requiredRole) {
    throw new GraphQLError('Insufficient permissions', {
      extensions: { code: 'FORBIDDEN' },
    });
  }
  return caller;
}
```

A protected operation could call `requireRole(context.user, 'admin')`. This helper checks exact role equality; it does not invent a role hierarchy. For instance, calling it with `'member'` does not automatically allow admins. Define hierarchies or allowed-role sets only if your policy requires them.

### How: resource permissions in a shared service

A project-specific check needs membership data. A **proposed**, not existing, table might be:

```sql
CREATE TABLE project_members (
  projectId TEXT NOT NULL REFERENCES projects(id),
  userId TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK (role IN ('viewer', 'editor', 'owner')),
  PRIMARY KEY (projectId, userId)
);
```

The following example assumes the current SQLite database/repositories, an imported `DatabaseSync` type and the helpers above. Its sample policy allows application admins to edit any task; other callers need editor/owner membership. Non-admin access to tasks without a project is denied, pending a separate policy for those tasks.

```ts
function updateTaskTitle(
  db: DatabaseSync,
  user: Caller | null,
  taskId: string,
  title: string
) {
  const caller = requireAuthenticated(user);
  const task = findTaskById(db, taskId);
  if (!task) return null;

  if (caller.role !== 'admin') {
    const membership = db.prepare(`
      SELECT role FROM project_members
      WHERE projectId = ? AND userId = ?
    `).get(task.projectId, caller.id);

    if (!membership || !['editor', 'owner'].includes(String(membership.role))) {
      throw new GraphQLError('Project edit access required', {
        extensions: { code: 'FORBIDDEN' },
      });
    }
  }

  // Existing title/input validation still belongs in the operation.
  const normalizedTitle = title.trim();
  if (!normalizedTitle) {
    throw new GraphQLError('Title must not be empty', {
      extensions: { code: 'BAD_USER_INPUT' },
    });
  }
  return updateDemoTask(db, taskId, normalizedTitle);
}
```

A resolver delegates to the service and preserves the existing loader invalidation:

```ts
const task = updateTaskTitle(context.db, context.user, args.id, args.input.title);
if (task) context.tasksByProjectId.clearAll();
return task;
```

This is a title-only example, not a replacement for the full update resolver. Reuse the permission rules for all reads and mutations. Moving a task requires checks for the source and destination projects. If permission can change concurrently between checking and writing, use a suitable transaction or include the permission condition in the write. A production design must also choose whether to reveal inaccessible resources with `FORBIDDEN` or hide their existence consistently.

### How: filter lists before pagination

A direct lookup, a root list and a nested relationship must all obey the same policy. For a non-admin caller whose membership permits reading, a root task list could use:

```sql
SELECT t.*
FROM tasks t
JOIN project_members pm ON pm.projectId = t.projectId
WHERE pm.userId = ?
ORDER BY t.id
LIMIT ? OFFSET ?;
```

Do not fetch a page and then remove unauthorized rows: pages become incomplete, and an overlooked path may expose data. Nested task loaders must use authorized queries or a permission check that safely covers every returned row. Request-scoped caching prevents sharing cached results between callers, but it does not enforce permission checks by itself.

### JWT role freshness

A correctly signed token may still contain an old role after someone is demoted. Short-lived access tokens limit this window. Immediate enforcement requires consulting current permissions, revocation state or a token-version mechanism. Token refresh alone does not invalidate an already-issued access token. Never allow users to choose privileged roles during token issuance.

## 3. Query-cost limits: reject operations with excessive estimated work

### Why

A depth limit bounds nesting. A page-size cap bounds one list. Neither bounds the total operation: 100 outer tasks can each contain 100 nested tasks, and aliases can request additional branches. DataLoader can reduce SQL reads without removing repeated response entries.

### How: calculate cost before execution

An illustrative policy is:

```text
scalar field: 1
object field: 1 + child cost
paginated list: 1 + requested page size × child cost
operation: sum of its top-level field costs
```

The current `demoTasks(limit: 20) { id title }` would cost `1 + 20 × 2 = 41` under this policy. Cost units are estimates, not milliseconds or exact database reads.

Use an analyzer rather than writing a fragment walker by hand. For example, `graphql-query-complexity` provides `getComplexity`, custom estimators and `simpleEstimator`. An Apollo plugin can call it in `didResolveOperation`, before execution. The following is an integration sketch; `schema`, `document`, `operation` and `request` come from that hook, and the GraphQL/library imports would need adding:

```ts
const variables = getVariableValues(
  schema,
  operation.variableDefinitions ?? [],
  request.variables ?? {}
);
if (variables.errors) {
  throw new GraphQLError('Invalid operation variables', {
    extensions: { code: 'BAD_USER_INPUT' },
  });
}

const cost = getComplexity({
  schema,
  query: document,
  operationName: request.operationName ?? undefined,
  variables: variables.coerced,
  estimators: [
    ({ type, field, args, childComplexity }) => {
      const paginatedList =
        (type.name === 'Query' && field.name === 'demoTasks') ||
        (type.name === 'Project' && field.name === 'tasks');
      if (!paginatedList) return undefined;

      const limit = args.limit ?? 20;
      const offset = args.offset ?? 0;
      if (limit < 1 || limit > 100 || offset < 0) {
        throw new GraphQLError('Invalid limit or offset', {
          extensions: { code: 'BAD_USER_INPUT' },
        });
      }
      return 1 + limit * childComplexity;
    },
    simpleEstimator({ defaultComplexity: 1 }),
  ],
});

// Example number only: choose a budget from measured legitimate queries.
const maximumCost = 1000;
if (cost > maximumCost) {
  throw new GraphQLError('Operation exceeds the cost budget', {
    extensions: { code: 'QUERY_TOO_COMPLEX' },
  });
}
```

`getVariableValues` comes from `graphql`; the complexity functions come from `graphql-query-complexity`. Coercion includes operation-variable defaults and rejects invalid variable values before estimating. Field arguments are then interpreted by the analyzer. The estimator handles the two application list fields that currently exist; every new list field needs an appropriate multiplier rather than silently inheriting a flat cost.

A complete integration must run on every executed request, including cached parsed/validated documents. Analyze the selected operation, count alias/fragment selections appropriately, bound the analyzer's own work, and test introspection and directives rather than introducing a blanket bypass. Cost libraries can conservatively count some selections that execution merges or skips; document and test the chosen behavior. Expensive searches or external-service fields may need additional weights, since list size alone does not measure their cost.

Measure costs for representative legitimate operations, pick a budget, log rejections without credentials, and tune from evidence. Keep the estimate consistent with resolver defaults: here omitted/null list limits mean 20. If these contracts drift, cheap-looking operations can execute expensive work.

## 4. Related request and execution limits

These are separate controls, not features added by the previous examples:

| Control | Typical implementation | Why it is separate |
| --- | --- | --- |
| Request rate | Gateway or middleware limits requests per verified user and/or client IP over a time window | Many cheap operations can overload a server |
| Body size | Gateway or HTTP parser rejects oversized request bodies before GraphQL parsing | Cost analysis happens after the body is accepted |
| Execution timeout | Application enforces a request deadline; downstream calls support cancellation | A small operation can call a slow service |
| Database timeout | Configure database statement limits, such as PostgreSQL `statement_timeout` | Ending the HTTP response does not necessarily cancel SQL |

With an Express-mounted Apollo server, middleware can apply body and rate limits before the GraphQL handler. This repo uses standalone Apollo; use its supported controls or deliberately plan an integration change rather than assuming Express middleware can simply be inserted. In multi-instance deployments, use a shared rate-limit store or gateway so every instance observes the same budget. Configure trusted proxies carefully before relying on client IP. If HTTP operation batching is enabled, count the contained operations/work, not just HTTP requests.

## 5. Organizing resolvers and services

The current single resolver file is reasonable for a small learning app. Split it when size or ownership makes navigation difficult, not because GraphQL requires multiple files:

```text
resolvers/tasks.ts       → GraphQL inputs, service calls, response handling
resolvers/projects.ts    → project-related GraphQL fields
resolvers/users.ts       → user-related GraphQL fields
resolvers/index.ts       → combines resolver maps by type and field
services/tasks.ts        → task operations and permission enforcement
services/authorization.ts → shared identity/permission checks
repositories/tasks.ts   → parameterized SQL
```

When combining maps, merge fields within `Query`, `Mutation` and object types; a shallow spread that overwrites the entire `Query` object can silently remove fields. File organization alone does not protect anything. All entry points must use the protected service/data-access path, including nested resolvers and loaders where applicable.

## 6. Tests to write before enabling these features

- Authentication: valid token; missing token on public/protected paths; invalid signature; expired/missing expiry; wrong issuer/audience; unsupported algorithm; malformed header; invalid role; provider subject mapped to the correct application user.
- Authorization: missing caller, insufficient role, allowed role, membership boundaries, alternate query paths, nested lists, moving tasks between projects, access-filtered pagination and cache isolation. Exercise stale role/revocation policy and concurrent permission changes where relevant.
- Cost: normal operation accepted, exact budget boundary, expensive operation rejected before any reads/writes, variable defaults, explicit nulls, nested multipliers, aliases, fragments, directives, multiple operations, analyzer limits and repeated requests using Apollo's document cache.
- Request limits: oversized bodies rejected before parsing, rate limits across instances, proxy/IP configuration, operation batching if enabled, and downstream work actually stopping when cancellation/timeout is claimed.

These concepts were left unimplemented to keep the lessons focused, not because a real deployment can ignore them. Implementing them requires an identity-provider contract, permission policy and measured operational budgets that this project has not chosen.

## Sources and verification scope

Reference APIs were checked against the npm READMEs for [jose](https://www.npmjs.com/package/jose) and [graphql-query-complexity](https://www.npmjs.com/package/graphql-query-complexity), the `jose` declaration files, and the installed Apollo/GraphQL types. The examples are instructional: external-provider verification, permission-service integration, cost-plugin enforcement and production limits have not been integration-tested here. Existing application tests do not establish that these hypothetical features work.
