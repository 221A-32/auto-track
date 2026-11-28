# Integrations

Platform-specific notes for the source and target adapters. The shared behavior (identity, retention, one-way sync) is specified in [design.md](design.md#behavior).

## Canvas (source)

Implemented by `plugins/plugin-canvas`. What follows was checked against the Canvas source and a live instance.

- **Connection:** instance URL plus exactly one kind of credentials:
  - **Cookies** of a browser session, pasted by the user as the value of the `Cookie` header, as a Netscape `cookies.txt` export (of which only the cookies for the instance host are kept), or as the bare value of the `canvas_session` cookie, the only one Canvas needs. This works where the institution does not let students create access tokens.
  - **Access token** generated under Account > Settings, sent as `Authorization: Bearer`.
- **Identity:** `GET /api/v1/users/self`; the returned user id and the origin of the instance form the connection identity. It is checked when a source is added or changed and at the start of every pull: the same account cannot be connected twice, and a source cannot be given credentials of another account.
- **Items:** `GET /api/v1/planner/items` from 7 days ago to 90 days ahead with `per_page=100`, following the `rel="next"` link until there is none. Nothing is saved unless every page was read. The next link is only followed on the instance itself. See the [Planner API](https://developerdocs.instructure.com/services/canvas/resources/planner). Ids are requested as strings (`Accept: application/json+canvas-string-ids`).
- **Mapping:**

| Task field | Planner item |
| --- | --- |
| Identifier | `{plannable_type}:{plannable_id}`; ids are only unique per type |
| Title | `plannable.title` |
| Description | `plannable.details` (planner notes only) |
| Link | `html_url`, resolved against the instance |
| Type | `assignment`, `sub_assignment` → assignment; `quiz` → quiz; `announcement` → announcement; anything else → other. `plannable_type` itself is kept as the source type of the Task, so rules can tell the rest apart |
| Course | One per `course_id` (or `group_id`); items outside any course share one |

- **Courses:** the planner only names the course of an item, so every pull also reads `GET /api/v1/courses?include[]=term&include[]=concluded`, and nothing is saved unless that list was read too. Groups and items outside any course are not in it and get the name the planner gives them, no term and no suggested short name.

| Course field | Canvas course |
| --- | --- |
| Full name | `original_name` if the user gave the course a nickname in Canvas, otherwise `name` |
| Suggested short name | The nickname if there is one, otherwise `course_code` as it is |
| Term | `term.name`, stored as Canvas gives it |
| Still running | Not `concluded`. A course that is over drops out of the planner, so it is looked up in this list and marked as over if AutoTrack knows it |

The short name is only a suggestion and is never derived by parsing: how an institution builds its course codes is not something the plugin knows. The user sets the short name on the Courses page. The nickname mapping follows the Canvas API documentation and was not checked against a live instance, as the test account has none.
| Due | See below |
| Done | The user's tick in the planner (`planner_override.marked_complete`) if they set one; otherwise submitted, graded or excused, and no redo requested |

- **Due:** for assignments and quizzes it is `plannable_date`, **not** `plannable.due_at`. `plannable_date` is the due date for this user, including an extension or a date set for their section; `plannable.due_at` is the date of the assignment itself and is empty when only sections have one. Pages, planner notes and ungraded discussions are due on their `todo_date`, if they have one. Announcements and calendar events have no deadline: their `plannable_date` only says when they were posted or start.
- **Session (cookies):** kept alive on a best effort basis. Canvas keeps the session in the `canvas_session` cookie and issues a new one with every response; a cookie stops working a while after it was issued (one day unless the instance changed `session_store.expire_after`). The plugin applies every `Set-Cookie` and saves the renewed cookies after each pull, so the session lasts as long as pulls are more frequent than that. Once it is gone the plugin cannot get a new one: automated SSO login is out of scope, and the user has to paste new cookies.
- **Availability:** the plugin tells the core the window a pull covers. An item due inside it that a later pull does not return is Missing; one due outside it, or without a due date, is Unconfirmed.
- **Failures:** a `401`, or a redirect (as to the login page), marks the source **Expired** and asks for new credentials. Any other failure marks it **Stale**. Either way the Tasks of the last successful pull are kept.

PrairieLearn and PrairieTest are planned for future support, and their adapters will follow the same contract.

## CalDAV (target)

- **Connection:** server URL, username, password. Discovery follows [RFC 4791](https://www.rfc-editor.org/info/rfc4791/): principal → calendar home → collections whose `supported-calendar-component-set` includes `VTODO`. Only those are offered as destinations.
- **Mapping** ([RFC 5545](https://www.rfc-editor.org/rfc/rfc5545.html) `VTODO`):

| Item field | VTODO property |
| --- | --- |
| Tag | `UID` |
| Title | `SUMMARY` |
| Course, type, link | `DESCRIPTION` |
| Due | `DUE` (date-time with timezone when available, otherwise date) |
| Link | `URL` |
| Completion | `STATUS`, `COMPLETED`, `PERCENT-COMPLETE` are read, never written |

- **Updates:** `PUT` with `If-Match: <etag>`; on `412` re-read the resource, merge completion properties, and retry once. On a `404`, or a `UID` that is not the tag of the item, a new resource is created.

## Microsoft To Do (target)

- **Registration:** a Microsoft Entra multitenant public client (work, school, and personal accounts) is the intended default; its client id is the constant `DEFAULT_CLIENT_ID` of the plugin. Until it is registered the UI offers only a custom registration (client id and tenant, default `common`). Either way the registration is a public client: public client flows must be enabled, and there is no client secret anywhere, since the device code flow and token renewal only need the client id. Delegated permission `Tasks.ReadWrite`; no redirect URI.
- **Sign-in:** [device code flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-device-code) via [MSAL Node](https://learn.microsoft.com/en-us/entra/msal/javascript/node/acquire-token-requests). Scopes `Tasks.ReadWrite offline_access`. The sign-in runs between the server and Microsoft: the browser is only shown the code, and the target is saved on the server from the finished sign-in, so tokens never reach the browser. The MSAL token cache is persisted per connection and saved again whenever MSAL renews a token; silent renewal runs before each request, and a failed renewal marks the target as sign-in required. Signing in again must be as the same account.
- **Mapping** ([Graph todoTask](https://learn.microsoft.com/en-us/graph/api/resources/todotask?view=graph-rest-1.0)):

| Item field | todoTask field |
| --- | --- |
| Title | `title` |
| Course, type, exact due time, brief, link | `body.content` (text), one line each |
| Link | `linkedResources[0].webUrl` |
| Tag | `linkedResources[0].externalId`, written when the task is created |
| Due | `dueDateTime`: the day it is due on, as midnight in the time zone of the target (see below) |
| Completion | `status` and `completedDateTime` are never written |

- **Due day:** the To Do app shows a due date without a time, so the plugin has to turn a due time into a day. Each target has a time zone (an IANA name, taken from the browser when the target is added) and a start of the day (`dayStartsAt`, default `12:00`). The day is the calendar date of the due time in that time zone, or the day before if the due time is earlier in the day than `dayStartsAt`: something due at 00:00 or 09:00 has to be done the evening before. `00:00` turns that off. The exact due time is in the body. Changing either setting writes every task again. How the To Do apps show the date after the user changes the time zone of a device is theirs to decide.
- **Lists:** `GET /me/todo/lists` for destination selection; tasks live under `/me/todo/lists/{id}/tasks`.
- **Updates:** the task is read with `$expand=linkedResources`; if it is gone (`404`) or has no link with the tag of the item, a new task is created. Otherwise `PATCH` writes `title`, `body` and `dueDateTime` only, so completion, categories, reminders and steps stay the user's. A task the user moved to another list has another id there and is treated as gone.
- **Holding:** a task with the category `AutoTrack: hold` (any case) is not updated.
- **Throttling:** `429`, `503` and `504` are retried up to three times, waiting as `Retry-After` says, at most 20 s each.

## References

Prior art that informed adapter boundaries. Their code is not used here.

- [caldav-canvas-gradescope](https://github.com/nyiyui/caldav-canvas-gradescope): Canvas Planner via cookies, published to CalDAV.
- [ms-todo-mcp](https://github.com/dcarrascosa/ms-todo-mcp): Microsoft To Do via device code with a persisted token cache.
