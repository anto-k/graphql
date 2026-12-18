# GraphQL Task API learning project

Current lesson: SQLite-backed tasks with nested projects and assignees. Queries: `hello`, `demoTask(id: ID!)` and `demoTasks`. Mutations: `createUser`, `createProject`, `createDemoTask`, `updateDemoTask` and `deleteDemoTask`. The full Task Management API and exercises are not implemented yet.

## Run with Docker

No host Node.js, npm, or SQLite installation is needed.

```bash
docker compose up --build
```

Open http://localhost:4000/graphql for Apollo Sandbox. To run in the background instead, use `docker compose up -d --build`.

```graphql
query {
  found: demoTask(id: "1") {
    id
    title
  }
  missing: demoTask(id: "99") {
    id
  }
}
```

## List tasks

```graphql
query {
  demoTasks {
    id
    title
    project { id name }
    assignee { id name }
  }
}
```

Returns tasks ordered by ID (text order), or `[]` when there are no matches. Without filters, returns all tasks.

Supply either optional ID argument, or both:

```graphql
query {
  demoTasks(projectId: "p1", assigneeId: "u1") {
    id
    title
    project { id name }
    assignee { id name }
  }
}
```

Both arguments must match when supplied together. Omitted or null arguments do not filter; unknown or empty IDs return no matches. Null does not mean “find unassigned tasks.” Optional `limit` and `offset` arguments page through the matching tasks after sorting.

```graphql
query TaskPage($limit: Int, $offset: Int) {
  demoTasks(limit: $limit, offset: $offset) {
    id
    title
  }
}
```

In Apollo's Variables panel, use `{"limit": 2, "offset": 0}` for the first page and `{"limit": 2, "offset": 2}` for the next. You can combine pagination with either relationship filter.

Omitted or null limit defaults to 20; omitted or null offset means zero. Offset alone skips matching tasks and returns up to 20. Limit must be between 1 and 100 inclusive and offset at least 0; invalid ranges return `BAD_USER_INPUT` rather than being silently clamped. Pages beyond the end return `[]`. Adding or deleting tasks between requests can shift page contents.

## Query a project and its tasks

```graphql
query ProjectTasks($projectId: ID!, $limit: Int, $offset: Int) {
  project(id: $projectId) {
    id
    name
    tasks(limit: $limit, offset: $offset) {
      id
      title
      status
      assignee { name }
    }
  }
}
```

Use variables such as `{"projectId": "p1", "limit": 10, "offset": 0}`; change offset to 10 for the next page. A missing project returns `null`. An existing project's `tasks` field returns only its linked tasks in text-ID order, or `[]` when empty or beyond the last page. Omitted or null limit defaults to 20; omitted or null offset defaults to zero. Limit must be 1–100 and offset at least zero, otherwise `BAD_USER_INPUT` is returned. Because `tasks` is non-null, invalid pagination makes its enclosing project null through normal GraphQL error propagation. Nested filtering is not supported. You can also request paginated `tasks` through a task's nested `project` field. Each project's page is independent; changes between requests can shift offset-based pages.

## Create a user

```graphql
mutation {
  createUser(input: { name: "Sam Lee" }) {
    id
    name
  }
}
```

Names are trimmed; blank names are rejected with `BAD_USER_INPUT`. Use the returned ID as `assigneeId` when creating a task. Creating a user does not create a login or authenticate them.

## Create a project and a linked task

Run these mutations separately in Apollo Sandbox. Each successful mutation saves a new record.

```graphql
mutation {
  createProject(input: { name: "My project" }) {
    id
    name
  }
}
```

Copy the returned project ID into the next mutation. The seeded user `u1` is Alex Morgan.

```graphql
mutation {
  createDemoTask(input: {
    title: "Practice GraphQL"
    projectId: "PASTE_PROJECT_ID_HERE"
    assigneeId: "u1"
  }) {
    id
    title
    project { id name }
    assignee { id name }
  }
}
```

Project names and task titles are trimmed; blank values are rejected with `BAD_USER_INPUT`. Project and assignee IDs are optional (omitted or null means unlinked); unknown IDs are rejected. Use `demoTask(id: "RETURNED_TASK_ID")` to read the saved task with the same fields. Tasks can also be updated or deleted as shown below. Updating or deleting users and projects is not implemented yet.

## Update a task

Replace the task ID with an existing task's ID. This example renames the task and clears its assignee while keeping its project unchanged.

```graphql
mutation {
  updateDemoTask(
    id: "PASTE_TASK_ID_HERE"
    input: {
      title: "Updated task title"
      assigneeId: null
    }
  ) {
    id
    title
    project { id name }
    assignee { id name }
  }
}
```

All update input fields are optional:

- Omit a field to keep its current value. An empty input `{}` returns the task unchanged.
- Supply a project or assignee ID to change that relationship, or `null` to remove it.
- Supply a title to replace it. Titles are trimmed; null, empty or whitespace-only titles are rejected with `BAD_USER_INPUT`.

Unknown project and assignee IDs are rejected with `BAD_USER_INPUT`. Validation failures leave the task unchanged. A missing task returns `null` before the resolver validates the input values.

## Task status

Every task has a required `status`, using the GraphQL `StatusEnum` values `TODO`, `IN_PROGRESS` and `DONE`. Existing tasks receive `TODO` when the database is upgraded. New tasks default to `TODO` when status is omitted, or accept an explicit enum value in `CreateDemoTaskInput`.

```graphql
mutation ChangeTaskStatus($taskId: ID!, $status: StatusEnum!) {
  updateDemoTask(id: $taskId, input: { status: $status }) {
    id
    title
    status
  }
}
```

Supply variables such as `{"taskId": "1", "status": "IN_PROGRESS"}`. In GraphQL query text, enum literals are unquoted (for example, `status: DONE`); in JSON variables, their values are strings.

Omitting status during an update keeps its current value. Explicit null is rejected during creation and updates with `BAD_USER_INPUT`. Unknown enum values are rejected by GraphQL. Any transition between the three statuses is allowed. Request `status` in task queries or mutation results to read it. Status filtering is not implemented.

## Delete a task

Deletion permanently removes a task. Use a throwaway task when practising; its project and user records will remain.

```graphql
mutation {
  deleteDemoTask(id: "PASTE_TASK_ID_HERE")
}
```

Returns `true` if the task was deleted, or `false` if it did not exist. Repeating the deletion returns `false`. After deletion, `demoTask` returns `null` for that ID and `demoTasks` no longer includes it.

## Learning progress

Completed: schema types and nullability, query and mutation resolvers, nested relationships, SQLite persistence, input validation, task creation/read/update/deletion, filtering by project and assignee, variables and named operations, limit/offset pagination with default and maximum page sizes for `demoTasks` and `Project.tasks`, persisted task-status enums, projects with nested task lists, and request-scoped project, assignee and project task-list batching with DataLoader, and operation depth validation. Automated tests cover these operations using isolated databases.

Learned conceptually (not implemented):

- JWT verification and authenticated identity in GraphQL context; how this maps to Express authentication middleware.
- Authorization using trusted JWT roles, ownership and project membership, with shared service checks across resolvers and access-filtered list queries.
- Resolver organization and separation of resolvers, business services and SQL repositories.
- Query-cost estimation using field weights and list-size multipliers, including nested lists, aliases, fragments and variables; rejecting operations above a budget before execution.
- How depth limits, pagination, request-scoped DataLoader batching/caching and query-cost limits address different sources of work.

The planned learning topics are complete. Authentication, authorization, query-cost enforcement and broader request limits remain unimplemented; learning these concepts does not make this API production-ready.

This is a learning API, not a production-ready service. It has no authentication or authorization; anyone who can access the endpoint can modify its data.

## Concepts learned without implementation

See the [GraphQL security implementation guide](docs/graphql-security-guide.md) for how and why to implement JWT authentication, shared authorization services, query-cost budgets and related request limits. It includes TypeScript/SQL examples, context and resolver wiring, and tests to write before enabling them.

These topics were learned conceptually; the examples are not installed or integrated into this application. The guide also explains resolver/service organization and the limits of the protections already implemented.

## Useful commands

Run these from the project directory in a second terminal if the first is running Compose.

```bash
# Type-check and test in temporary containers.
docker compose run --rm --no-deps api npm run check
docker compose run --rm --no-deps api npm test

# Follow the server logs.
docker compose logs -f api

# Restart the server.
docker compose restart api

# Stop and remove containers, keeping the database volume.
docker compose down
```

Source files under `src/` are bind-mounted into the container. The development watch command reloads changes; rebuild the image after dependency changes.

## Where the data lives

Compose sets `DATABASE_PATH=/app/data/tasks.sqlite` and mounts the Docker named volume `sqlite_data` at `/app/data`. The database survives server restarts and normal `docker compose down`. Do not use `docker compose down -v` unless you intend to delete the persisted database.

Tests create independent in-memory databases by default. The file-creation test uses its own temporary directory and removes it afterward. Demo initialization creates the table if missing and inserts task `1` only if that ID is absent; it does not overwrite existing rows. Numbered migrations come in a later lesson.

## Request flow

`server.ts` creates the database and calls `createContext(db)` for each request. Each context shares the database connection but owns fresh `projectById`, `usersById` and `tasksByProjectId` DataLoaders. Creating the loaders does not run SQL.

The `demoTask` resolver calls `findTaskById` in the task repository, where a parameterized SQL statement fetches the row. When nested task projects are requested, `Task.project` calls the loader. It collects project IDs into batches, reuses duplicate lookups within the request, and calls `findProjectsByIds` with a parameterized `IN` query. The batch function returns results in requested ID order, using null for missing projects. Later uncached lookups can cause another batch during the same request.

An isolated regression test verifies that five tasks with nested projects use two SQL reads: one for tasks and one for projects, rather than the previous six. Queries without nested projects do not trigger project reads. `Task.assignee` uses `usersById` and `findUsersByIds` in the same way. Tests verify that five tasks requesting only assignees use two reads, while requesting projects and assignees together uses three. Null relationships do not trigger loader reads. `Project.tasks` uses `tasksByProjectId` and `findTasksByProjectIds` to fetch pages for multiple projects. The loader caches by project ID, limit and offset, and batches projects with the same page settings into one parameterized query. Different page settings use separate batched reads. SQL uses `ROW_NUMBER() OVER (PARTITION BY projectId ORDER BY id)` to select a page per project before returning rows, rather than limiting the combined result or fetching every row into JavaScript. This bounds returned rows, but SQLite may still scan and rank many matching tasks. The loader preserves task-ID ordering and returns an empty list for projects without tasks. Tests verify that five tasks requesting `project { tasks { id } }` with the same page settings use three reads: the root tasks, related projects and nested task pages. Successful task creation, updates and deletion clear all this request's cached task pages so later mutation fields see fresh lists.

GraphQL selects the requested fields and serializes the response. Apollo closes the database when the server stops.

## Operation depth limit

Apollo uses `@graphile/depth-limit` to reject queries and mutations deeper than 4 object-selection levels before resolvers run. Its exported adapter types also require `@envelop/core`, installed as a development dependency for type-checking; this server does not use Envelop. The top-level object field counts as level 1; scalar fields do not add a level. For example, `demoTasks { project { tasks { assignee { name } } } }` has depth 4 and is allowed. Adding another object level is rejected with `GRAPHQL_VALIDATION_FAILED`, without running database queries or mutations.

Aliases and fragments cannot bypass the limit. Fragment wrappers do not add depth, but the fields inside them do. The package's other defaults remain active: up to 4 nested list selections and 2 recursive uses of a field. Introspection has separate defaults (depth 12, list depth 3, recursive field depth 2), allowing the standard development schema explorer query. Production introspection remains disabled.

Depth measures nesting, not the number of returned records or sibling fields. It does not replace pagination caps, query-cost limits, authentication or authorization.

## Known dependency warning

The initial dependency audit reported high-severity advisory GHSA-c4qx-w738-7hr3 in Apollo's transitive `@graphql-tools/utils` dependency. A compatible `npm audit fix` did not resolve it. This remains unresolved; no forced major-version override has been applied.
