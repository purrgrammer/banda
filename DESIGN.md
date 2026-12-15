# banda: design

banda is a band of agents that work with the owner, running on the owner's own machine. Each agent is an
face and a name, with one conversation that never ends, a personality in the owner's words, the connections it may use
and the routines and watches it keeps; the owner talks to each directly, or to several at once in a group. They
research, write, keep track of things and work with the owner's services in a computer of their own, keep working while
the owner is away, wake on schedules and on what they follow, and ask before anything consequential leaves their
computer. Everything an agent does, finds, asks or makes appears in its conversation, as a message or as a rich object
the owner acts on in place.
There is no other screen. The owner works with the band through one app, on the web, as an installed app on the phone
and on the desktop. All state lives in one store on the owner's machine. This file holds the ideas and the rules; the
code holds the details. If a sentence here only restates code, delete it.

## Pillars
1. **Sovereign.** The owner's machine holds the only copy that matters: the store, the blobs, the workspace. Nothing
   needs a vendor to keep working, and nothing is lost when one goes away. The model provider is a named, swappable
   choice, local models included.
2. **Private by structure.** Credentials never enter the computer where the agent's code runs. Boundaries are what is
   mounted, what is reachable and which process runs what, never an instruction in a prompt.
3. **Safe by consequence.** The owner is asked only about what cannot be undone or what sends data out, shown as the
   exact thing that will happen, once. Everything else runs freely inside the box.
4. **Durable.** Every promise the agent makes is a stored wait, routine or watch, never something the model has to
   remember. A crash, a restart or a week offline loses nothing and does nothing twice.
5. **Just a chat.** The owner sees agents and their conversations, never Docker, YAML, diffs, tool traces or ids. As
   agents take on more, the app asks less of the owner: no screen to supervise, no list to manage. The raw transcript
   exists behind activity disclosure, for whoever wants it.

## Bets
1. **The agent is the object; the chat is its surface.** Every agent has one chat, its identity, personality, memory,
   connections, routines and watches, and the owner talks to it directly. The owner never manages threads: a routine's
   run, an ask and a result all land in the agent's one conversation.
2. **What the agent is made of is files.** Agents, routines, watches and memory are plain text files in the workspace,
   inspectable and editable by the owner or an agent. The store holds what runs and what is in effect, never a second
   copy of a definition. A connection is the exception: a definition banda ships and a choice the store holds, so nothing
   the box writes can reach one.
3. **An agent speaks only through its speaking tools.** The only way to reach the owner is a speaking tool, one per
   act: `message_user` for words, `ask_user`, `react`, `publish`, …; in a group, `message_group` posts the words to its
   room in `message_user`'s place. Proactive
   work with nothing worth saying says nothing, so the agent works in the background like a colleague, not a chatbot;
   but the owner who wrote is always answered, which the daemon enforces rather than trusting the model to.
4. **Silence is the default.** Proactive work runs often and speaks rarely: a run decides whether anything is worth a
   message, and most say nothing. What a routine finds is a message in its agent's chat, which becomes unread; only
   work that needs the owner interrupts.
5. **The form of a reply is part of the answer.** A thing the app knows (a pull request, a draft, a question, a
   routine's run, a file) is a card the owner acts on in place; prose where prose fits. Connections ship curated, with
   their objects drawn by the daemon, so the first one works out of the box.
6. **One durable store.** pi-durable owns conversations, tasks and documents. Nothing else is a source of truth.

## Words
agent, band, group, chat, turn, queue, message, part, tool, wait, draft, permission, routine, watch, event, connection,
account, object, harness, session, artifact, work, memory, box, workspace, gateway, inference, device. One word per thing, in code, docs and
the UI; a harness and the box alone have two, "harness" in code and docs and "coding agent" in what the owner reads,
"box" in code and docs and "the band's computer" in what the owner reads.
The words the rules lean on:
- **band**: the owner's agents, as the sidebar lists them.
- **origin**: where a message came from (gateway, peer, thread); **replyTo**: the origin a Turn's messages and asks go
  to.
- **ask**: what a Wait shows the owner (a choice, a form, text); an **approval** is an ask whether an effect may run; a
  **draft** is the effect it shows, stored whole.
- **permission**: a stored, scoped approval the owner gave (once, for a task, for a time, always), within the floor.
- **group**: a chat with several agents as equal participants; its shared message history is the context they receive.
- **routine**: a file in its agent's `agents/<agent>/routines/`, or the shared `routines/`, that wakes its agent on a
  timer.
- **watch**: a file in its agent's `agents/<agent>/watches/`, or the shared `watches/`, that wakes its agent when an
  object in a connection changes, until what ends it.
- **event**: a routine's or a watch's wake as the chat shows it: what fired or what changed, and when, before the
  agent's reply.
- **connection**: a service the band can work with (GitHub, mail, a calendar); an **account** is one sign-in to it
  ("GitHub · @bandarra"), and a connection may have several.
- **harness**: a coding agent on the owner's computer that the band hands work to over ACP (Claude Code, Codex, pi); a
  connection whose account is the owner's code folder. A **session** is one piece of work a harness does, from the
  agent's ask to its end. The owner never reads "harness": the app says the harness's own name (Claude Code), and
  "coding agent" for the kind ("Add a coding agent").
- **box**: the one computer the agents work in (The box). The owner never reads "box": the app says "the band's
  computer", and under a heading that already names it, its state alone ("Off", "Starting…").
- **object**: a thing in a connection the owner recognises (a pull request, an issue, a check run), drawn as a card.
- **citation**: a numbered note in a message whose address the chat read; what it shows (its title, address and
  description) is the read's, never the message's ("Messages").
- **artifact**: a work product the agent made (a document, a table, a page), shown beside the chat and versioned in
  the store.
- **work**: an agent's panel's first tab, what it made and what it does on its own: its **Library** (the artifacts its
  chats published) and its **activity** (its routines and watches, whose runs open the activity view of a run).
- **notice**: an entry telling the owner something went wrong, such as a message that was not delivered.
- **attachment**: a file a message carries, in either direction; **blob**: its bytes, stored once by their sha256.
- **inference**: one bounded model request outside any chat, on a tier's model, whose answer the app reads on the spot
  (a face from a description); nothing is stored but what it cost, and no tool runs. Work that uses tools, answers to a chat or must
  survive a restart is a turn.
- **device**: a phone (or another computer) the owner paired, known by its Iroh endpoint id; it reaches the daemon
  from anywhere and acts as the owner.

## Core
| Primitive | What it is |
|---|---|
| **Agent** | `agents/<name>.md` in the workspace: identity, model and personality; one chat, its memory, its connections' accounts, its routines and its watches |
| **Group** | one shared message history and one hidden execution chat for each participating agent |
| **Chat** | a conversation running one agent; a group presents its shared history as one chat |
| **Queue** | a chat's inputs waiting for a run (pi-durable's inbox): the owner steers, everything else follows up |
| **Turn** | a task per input: submits it, waits for the run to settle |
| **Message** | what a speaking tool sends to the Turn's `replyTo`: parts, at-least-once, in order per origin |
| **Wait** | a task a tool call or a release parks on, with an answer slot the owner fills: `ask`, `deadline` |
| **Draft** | an effect leaving the box, stored whole and shown for approval; approved, it runs exactly as stored, once |
| **Permission** | a stored approval with a scope; an effect within an open permission runs without asking |
| **Routine** | `agents/<agent>/routines/<name>.md` (its agent's own) or `routines/<name>.md` (shared) in the workspace: when it runs (a timer) and what it asks; its task submits those inputs to its agent's chat |
| **Watch** | `agents/<agent>/watches/<name>.md` (its agent's own) or `watches/<name>.md` (shared) in the workspace: the object it follows, the account it looks with, what ends it and what matters; its task keeps the reading and submits each change to its agent's chat |
| **Connection** | A definition banda ships (`shipped/connections/<name>.json`, one schema), on in a home by a switch: a service's tools, which only read, and its objects; its accounts' credentials stay with the daemon. A server the owner adds by its address is a record in the store |
| **Harness** | `shipped/harnesses/<name>.md`, or a command line the owner gave: an ACP agent on the owner's computer (or banda's own adapter around one that speaks something else), connected in the owner's code folder, for the agents the owner turns it on for |
| **Object** | the daemon's rendering of one thing in a connection, read with an account's credentials for the owner's eyes |
| **Gateway** | where the owner reaches the band: the app and the CLI |

pi-durable is experimental, so the primitives live in one module.

## The app
The app is the owner's only way to work with the band, and one codebase serves every place: the daemon serves it on
loopback, it installs as a PWA on the phone and desktop, and the desktop app is a shell around it: it starts the
home's daemon or attaches to the one running, keeps it running when its window closes, and stops it on Quit. It is
built around what the agent does, not around what the model emits. It has three surfaces: the sidebar, the chat and
the chat's panel.
Settings are sheets or plain pages reached from them. Nothing else. A feature joins only if it helps the owner delegate;
one that gives them one more thing to manage stays out.

- **First run meets an agent.** The first screen is the first agent's face, its name and one line, then the providers
  to pick from, each a row with its logo and name; the one picked signs the owner in, or takes a key where it has no
  sign-in. One screen, no other step. A credential found outside banda (an ANTHROPIC_API_KEY around the daemon) is
  named by where it came from wherever providers show, never passes for one connected here, and can be connected
  over; first run stays until the owner picks it, so a key they never saw is never what the band silently thinks with.
  **First run ends when the lead has answered the owner once, not when a credential is saved.** A provider picked,
  by any way in (a key, a sign-in, a credential from the environment taken as the pick, a server of the owner's), the
  app asks the daemon for the greeting: one turn into the lead's chat with the daemon's words, queued as a routine's
  wake is, nobody's input, drawn as nothing; the lead's reply is the chat's first message, and the real greeting is the
  check of the credential. The greeting's turn is the chat's first as any other: the same tools and the same prompt
  as the turns after it, so what the lead says it does is what it has, and the prefix the provider caches is shared.
  The screen says the lead is greeting the owner, with Cancel from the first moment, and that its computer is
  getting ready while it is, since a tool that runs there waits for it; the prompt itself never waits for the
  computer: a workspace that was never made holds no memory, and nothing waits for it. If the
  turn fails for any reason (a refused key, no network, a quota, a model that is not there), the same screen says so
  in the words the chat uses for that failure and the way on that screen offers, with three ways on: try again, pick
  another provider or change its key, and go in without a greeting, so no one is locked out by a provider's outage;
  the credential stays, and the chat never draws the failure: it is the screen's. A lead that cannot greet lets the
  owner in. Asked twice, by two tabs, after a reload or a crash, it is one greeting. A home that already has any
  chat, with any agent by any way, never greets, and no agent made later does: a greeting is a paid turn. A chat
  that shows nothing yet, the lead's after a greeting cancelled or gone in without among them, shows the agent's
  description and complete, broadly useful requests a tap sends as written, none needing a connection; nothing the
  app draws passes for a message the agent did not send.
  Returning owners open straight into their last chat. While the box starts, the chat says so in a line above the
  composer ("The band's computer is starting…"), never only a footer notice; off, the line says the fix and offers Start
  it where starting again can help. A start the owner did not press is said once it has run a second, so one over
  sooner flashes nothing. It speaks of the computer only (its browser is said in Settings and the work line),
  and says nothing while banda itself does not answer, whose notice is the one that is true then. If a provider later fails, the chat says who, what and the fix
  ("Mara can't answer: your Anthropic sign-in expired · Sign in again"). A provider's sign-in that stops renewing is
  the provider's health, never anyone's pause: known from where it failed (its refresh), never from what an error says;
  checked again on its own, asking no model; called expired only once its checks kept failing, without a break, for a
  quarter of an hour (a failure after a time nobody checked, the lid shut or the daemon stopped, starts the count again),
  so a blip of the network says nothing; once confirmed it stays, a sleep included, and is cleared only by evidence: a
  renewal that works, a newer sign-in read (renewed in another process), signing in again, or signing out.
  While a provider's renewal fails, unattended work that thinks with it waits: a routine's due run waits on the
  provider's check and a watch goes on looking while waking its agent waits, burning no run, counting no failure and
  writing nothing to a chat. What waits is derived from the provider the agent thinks with now, never a pause of its
  own: another provider failing holds nothing, and an agent moved to another provider goes on with it. The owner's Run
  now and Check now are tried anyway, and a renewal that works clears it. Held work never wakes itself: while anything
  waits for a provider, its check is alive, and a start checks it at once. Once it works, a routine runs once for
  every due time that came meanwhile, its wake saying it runs late and for how many (as any run that starts late
  does), and a watch wakes once with all it saw; a due time that a run the owner started meanwhile still covers is
  done by that run, with no notice. The lists say so in the daemon's two states. Until the sign-in is called expired
  banda is still checking and there is nothing to press: "Waits for Anthropic · checking again soon", "Still looking ·
  waking Mara waits for Anthropic · checking again soon". Once it is, it is the owner's, with the fix: "Waits for your
  Anthropic sign-in · Sign in again", "Still looking · waking Mara waits for your Anthropic sign-in · Sign in again".
  Then too the chat of each agent that thinks with it says so in one line above the composer ("Mara can't answer: your
  Anthropic sign-in expired · Sign in again"), never a message, so never unread, gone once it works; a reply that failed
  in that same outage says the same, known from the store as it failed and never from the provider's words; and each
  device notifies once for that outage, however many chats and runs it holds, a reload or a relaunch included.
- **The sidebar** is the band: one row per agent and one per group, and nothing else. A row is the agent's face
  (40px) or the group's faces (two overlapping; more, a count), its name, one line of its last message ("You: " when
  the owner wrote it), the time at the right and an unread count. Rows order by the latest message. Pinned agents and
  groups sit above the rows as tiles of one size, three to a row and scrolling sideways past that; a tile shows what it
  wants of the owner at its face's foot, the unread count or a dot while it waits, and is pinned from its own corner
  (on the phone, by a long press). Unread rows get a
  bold name, an ink excerpt and an ink count on a neutral pill; read rows are muted. When an ask is open in a chat,
  its excerpt reads the ask in ink ("Waiting: send the email to Ana?"), a dot marks its face, and
  the tab's title counts the chats with an ask, then unread, and the desktop app's tray icon carries a dot while either is not zero; on the desktop an open ask also fires a local notification, which needs
  no vendor, while a routine's message only badges. A harness's ask notifies with the harness and the kind of thing asked, never the
  command, the path or the project's name, any of which would sit in a banner on a lock screen. The agent's face says what it does: it works, looks up at the owner while something waits
  on the owner, stops on a failure the owner must act on, celebrates a routine's word until it is read, and dims while
  its routines are paused. The header
  holds the app's name, search (Cmd/Ctrl+K: with nothing typed, the band's rows, a switcher; typed, agents, skills and
  pages found in the app, then the chats' messages, each opening its chat scrolled to it) and a quiet
  "+" for a new agent or group, and one menu: Skills, Connections, Settings. A dot on the menu, and on its item, says
  something there waits on the owner, and the page it opens says what: a skill the box added or changed, to review; a
  connection not reached, or an account to sign in to again; a provider whose sign-in expired, which Settings opens
  on. A skill the box removed has nothing to allow, and a
  connection's change is answered in the chat, so neither lights it: the dot never cries wolf. The footer holds only the
  daemon's notices. Collapsed, the rail shows faces alone, the menu below them.
- **The chat** is one timeline where the owner's words, the agent's messages, events and cards share the transcript.
  Agent chats, groups, settings and artifacts share a 48px title bar. The agent's face, two faces for a group, or
  the page's icon sits in the same slot before the title. Detail pages link back to their parent in the title bar.
  A chat's title bar holds its name alone, nothing beneath it: what needs the owner's attention is an ask's card in
  the feed, and the feed's working line shows when an agent works. Tapping the chat's name opens the panel
  on the phone and toggles it on the desktop. The owner's messages sit on
  the right in ink-filled bubbles, the agent's on the left as bubbles, its face and name above each run of consecutive
  messages (on the phone the face alone, the name once at the top); day separators; an unread divider where the owner
  last read; "jump to latest" when scrolled up; times on hover or tap; paged backwards from any point, so a search
  result or a card from last month opens in place. A chat is read when its newest message was on screen with the window
  focused, and the row updates then. Each part of a message is its own affordance: text; files (below); a **question**
  in a bubble with its choices and a way to dismiss it, an answer typed in the composer appearing as the owner's words
  beneath it; a **draft** in a bubble for a simple native approval or a card for a richer preview; a **view** of the
  browser, live, with take-over; an **artifact** card that opens in the panel; an **object** card; a sign-in handed to the
  owner; a reaction. Events and
  asks draw as lines in the feed, in place: a routine's run, a change to accept, a connection to finish signing in to,
  an error. Work in progress is said once, by the **working line** at the foot of the feed, above the owner's
  messages still waiting: for as long as agents work, their faces (28px, side by side in a group, three and then a
  count; still under reduced motion), its label naming who ("Mara and Sancho are working"), and beside them what they
  do now, in words: what the running tool does ("Reading notes.md…", "Running a command…"), "Thinking…" while the
  model thinks, and "Working…" when nothing says more. The words stay for the whole of the work, after what the agent
  showed and after the owner answered an ask, and change as the work does; they never say a tool that ended or a
  step that did not happen. An agent that waits on the owner is off the line, as its ask says so; one at work beside
  an open ask it does not wait on stays. The line goes once no one is left on it. A tap opens their activity. The feed has no other
  working sign, never a tool row, never a typing indicator of its own (the faces on the line think, beside "Thinking…"), and a reply carries
  no face it did not have before. A page an agent read (`web_fetch`) or a search it made (`web_search`) is no row
  either, however many: the sources an answer rests on are in its words, as links and as the notes that cite them
  ("Messages"), a citation drawn by the read's title and linking the address the read gave, never the link the
  model wrote, and every read and search, failed
  ones too, is in its activity, a search as "Searched" and a page as "Read"; a reply
  that failed says so as any reply does. Any message can be copied. Every destructive action (forgetting a fact, removing a member,
  taking back a permission, archiving an agent) asks first, in its own verb, with a way to keep things as they are. A reply that
  failed, a message that was not delivered, or an agent that did not answer, ends in one tap, "Try again", which sends
  the owner's "Try again." in their own words: what they asked stays where it was, and the agent answers it.
- **Files are rich wherever they appear**: sent by the owner, made by an agent, or attached in the composer. An image
  shows inline, zoomable; a PDF shows its first page and its page count; a document, a sheet, a text or code file
  shows a card with its name, size and a glimpse of its content (a sheet's first rows, a document's first lines, code
  coloured); audio and video play inline. Tapping opens the file in the panel (full screen on the phone): the PDF
  paged, the image zoomed, text and code readable, a sheet as a table, with Download and Open in the device's apps.
  Previews are drawn by the daemon from the bytes, never by code the box wrote; a file the daemon cannot preview
  shows its card.
- **Long text folds, never cuts.** A preview of someone else's words (an email's body, a Slack message or quote, an
  event's or a file's description, a harness's words) stands at a bounded height, counted in lines of its type and
  fading out at its foot, with "Read more" to open the rest in place and "Show less" to fold it again. Whether it folds
  is measured at the width it is read at, and a text that runs past the fold by a line or so shows whole, so a button
  never reveals less than it costs; a link the fold hides opens it when the keyboard reaches it. A message in the chat, the text
  of an approval and a change to accept are never folded: what is said or approved is shown whole.
- **The composer** is ai-elements' `prompt-input`: text, attachments (previewed as above), send. It stays the
  same while the agent works: what is sent shows in the chat at once, as any message, until the run takes it (see
  Queue), so writing never waits on the agent or stops it. Send is offered only once there is something to send, words
  or files: an empty message never goes, however often Send is tapped. `@` autocomplete everywhere. In a direct chat it inserts
  a reference to an agent; in a group it targets members for work. Its draft, words and files, is kept per chat on
  the device until sent, through navigation and reloads; a send takes back only what it sent, so whatever is written
  or attached while it is on its way stays. Enter sends and Shift+Enter breaks a line. No transcript mode, model or
  tier choice lives here.
- **The approval card** is the daemon's, plain, identical whoever the agent is: what will happen, on its object where
  it has one, the account it acts as ("as @bandarra on GitHub"), its text editable where the owner may edit it; an
  action with money or no way back lists its facts (what, when, how much, paid how, the way back); one primary button
  that is the effect's own verb (Comment, Send, Merge), a quiet one that says what will not happen ("Don't merge"),
  and at most one offered scope as a single row ("Don't ask again for this
  task"). Every other permission is granted and revoked from the Access tab of the agent's panel. An agent's
  change to its own file is a card showing the resulting text in full, the old behind "What it was", with Allow and
  Keep as is. A "waiting on you" pill sits above the composer when an open ask is out of view; tapping it scrolls
  there. A card with nothing left to do folds into one row of the feed, what was done and to what, with the card
  behind it; who did it is said only in a group, as on messages.
- **Activity has three depths**: the working line in the feed; a readable timeline opened from that line or a quiet
  action beside a message's Copy; the full transcript, opened by any timeline item in the same sheet, with a way back.
  Hover, focus or a phone's long press reveals a message's actions. The sheet is full-width on the phone. It inspects
  that work, not every chat on the device, and stays on it when more work arrives. In a group, the reply identifies
  the member's own work; the group's working line lets the owner choose a member.
  The transcript starts with the recorded system prompt collapsed and the complete toolset offered to that model
  request, unused tools included, each description and schema available in full. Then come the input and chronological
  records: provider-exposed thinking, model notes, arguments, results, asks and errors. Thinking is never invented;
  timeline labels describe recorded actions, never a model's retrospective explanation. Historical context is what
  that request was sent, never today's agent definition. These are views of the same stored facts, not a second log,
  and inspecting them never submits work.
- **The panel** is a 20rem column at the right on the desktop, open by default on wide screens, and a sheet from the
  header on the phone. The chat beside it never narrows past the phone's width (24rem): a window without room for
  the band, the chat at that width and the panel opens the panel in the chat's place, as the phone does. An agent's panel is the agent's whole home; it has no settings page of its own. At the top, the
  face large and the name; below, four tabs. It opens on Work when either of its sections holds something; else on
  Access while it can reach nothing; else on About. **Work**: what the agent made, then what it does on its own, each
  section only when it holds something, and one quiet line saying what will appear there when neither does, with the two ways to start one: Add a routine, and the Watching section's Follow, which takes a
  link. Its **Library**: the artifacts the agent's chats published, the newest first, one row each at its
  current version (an artifact is one thing however many versions it has: its title, its kind, the version when past
  the first); five show, and "Show all" the rest in place; a row opens the artifact. Its **Activity**: what wakes the
  agent unasked, its routines and its watches, whose runs open their activity as every run does. Routines on (a switch) and Add, then rows (name, when in
  words, next run, last run and what it said, paused; run now and pause in now on the row; tapping opens its editor) or,
  with none, one example in muted text ("Every weekday at 8:00, …"); Add opens a short form the daemon writes as the
  owner's own file. Beneath them, **Watching**: rows (the object as the owner's references draw it: the service's mark,
  its state and its title; what ends it, when it last looked and what it last saw, paused or done; Check now, Pause and
  Stop on the row, Stop asking first; tapping opens the watch: the object's card, what matters, its actions); Follow
  takes a link, and an object's card in the chat offers it too. Wherever a watch names its object (its row, its lines
  in the chat, its card) it draws it as the owner's references are drawn, never as a bare link. **Access**: the
  connections first, one row per
  connection with one switch per account and Connect when none is signed in, then what the agent may do without
  asking, each revokable. **Memory**: the facts, editable and deletable. The face and the name at the top are
  edited where they show: a tap on the face picks another, a tap on the name edits it in place. **About**: the
  **personality**, a text in the owner's words, the body of the agent's file, whose placeholder is a complete example
  in the owner's voice; thinking (Quick, Balanced, Deep), never a model's name;
  archive. A file or artifact the owner opens replaces the tabs
  until Back (an artifact's versions, edit and restore). The browser is not in the panel: the chat already shows it.
  A group's panel has no tabs: its members, who may be added, and archive. **New agent** is a short sheet, the face
  defaulted, a name and a personality that three tappable starters fill (Researcher, Writer, Keeper of the calendar):
  naming a friend, not filling a form. No description, no interview.
- **Connections** is a page from the band's menu and from Settings: every service the band can work with, a tile each
  (its accounts, or Connect), so the owner connects before any agent needs it. A chat
  that needs a connection carries the connect card instead of pointing elsewhere.
- **Settings** is one page: the model providers (connect another, add another account of one by name, switch the
  band to one account, sign out of each; the models the tiers use); connections (every account across
  services: sign in another, sign out, which agents use it); agents (the limits on groups; archived agents and groups,
  to restore); appearance; shared memory; Pause all
  routines; Advanced (show how the work is done on this device; the computer's state).
- **The phone** shows the sidebar first, full width; a row opens its chat full screen with a back control; the
  header's name and a routine's or a watch's event line open the panel's sheet; the composer sticks to the
  keyboard, the pill above it; the enlarged browser has a full-screen landscape mode with Give back pinned. The same
  hierarchy as the desktop, never a different one.
- **Keyboard**: Enter sends; Cmd/Ctrl+K searches; Cmd/Ctrl+1 to 9 open the band's rows; Esc closes the panel or a
  sheet.
- **Work products beside the talk.** What the agent makes (a document, a table, a plan, a page) is an artifact: a
  card in the chat, a first-class object in the panel, editable by the owner, with its versions kept in the store, so
  any version can be restored. The agent prefers a card or an artifact over prose when what it says has structure: an
  itinerary is an itinerary, not a long reply. An artifact the owner edits is the owner's version, and the agent reads
  what they changed as their words.
  - The agent publishes a file of its box with `publish`; each publish of the same path is its next version, and
    the same bytes make none. Every version's bytes are a blob the artifact holds, restorable byte for byte.
  - The owner edits (text) or restores (any version) on the newest version only, so nothing is lost to an edit made
    meanwhile. Their version is written back into the box only while the box's file holds the bytes it is known to
    hold, in one step from the box's side: the file is moved aside, hashed, then replaced or put back. Never over a
    change the box made since and never through a link; removing the artifact ends its pending write-backs without
    writing or telling. The chat is told at its run's next boundary: what the owner changed reaches the agent as their
    words; everything else as data, quoted, and a restore names the version, never its bytes, which the box wrote. A
    title or path is one plain line: no control or invisible characters.
  - A page renders in a sandboxed frame with an opaque origin, sealed from banda: the app, the token, cookies,
    storage, the daemon's API and the window around it. Its own scripts may run, but it loads no outside code, keeps
    nothing between visits (it has no storage of its own) and cannot navigate the app or open another window: what the
    box wrote never runs on the daemon's origin or reaches the token or the API. It is not sealed from the internet: a
    page shows images from any https address, and its scripts can send what the page holds that way or over WebRTC,
    which banda cannot stop in a browser. The app's own policy is never widened for it: a frame inherits the policy of
    the document that made it, so the page is a document of its own that isolates itself. The app writes it into its service worker's cache
    at `/page/<artifact>/<version>` and frames that path; the worker answers it with a policy that sandboxes it
    (scripts, nothing else) and holds the page's limits. The phone's shell has no worker: its web view answers
    `/page/*` itself, with the page the app handed it and the worker's own headers, which the build writes once for
    both. Where banda cannot vouch for that isolation it says so rather than show a hole, through four closures:
    - the daemon answers `/page/*`, and any request a frame makes, with an empty, sandboxed 404 that is never
      kept, never the app or a route of its own. The app's own origin cannot answer with nothing: a frame gets the
      file it asked for under that same sandboxing policy, so it runs and loads nothing, never kept either. A browser
      that does not say what a request is for (no `sec-fetch-dest`) is answered as a window, so there a frame can load
      the daemon's tokenless routes, which hold nothing of the owner's;
    - the worker answers every other request of a frame the same way, so a page that navigates its frame lands on
      nothing. The phone's web view cannot tell a frame's request from the app's own, so it answers `/page/*` alone;
      there the frame is sandboxed by its attribute too, which no worker needs to see past, so whatever a page
      navigates its frame to is as sealed as the page;
    - the app does not run inside a frame;
    - where nothing answers the app's frames (no worker controls the app: a hard reload, a first load before it took
      over, a browser without one), the app frames no path: the page is a sandboxed `srcdoc`, where its scripts cannot
      run, and the app says so over a page that needs them, or in its place when nothing shows without them. A frame
      whose load cannot have been the page (the browser no longer has a worker for the app, or the worker no longer holds the page)
      falls back the same way. The app says "Reload banda" exactly when a reload would run the page's scripts: all of
      them are the page's own, and a reload has a worker serve it.
- **The browser** appears as a live view inline in the conversation using it and in the panel, small: a status, a
  preview, a take-over, never a workspace that invites supervision. The preview or Open enlarges it for reading and
  take-over, with Give back and Stop. Closing an enlarged view hands control back before hiding it, including when a
  take-over is still in flight; if hand-back cannot be confirmed, the view stays open with a retry. Nothing is drawn
  over the page the agent reads.
- **What needs the owner stays in the chat**, where it was raised, and the row says so: the layout never reorders
  itself from watching the owner; it changes only by the state of the work.
- **Voice and touch are one loop.** The owner can speak or type in the same chat; a spoken message is transcribed on
  the owner's side of the boundary and arrives as text with its audio attached. A control on screen is always the way
  to approve: voice never approves anything on the floor.

What leaks no developer concept: no ids to type, no model strings, no file paths, no diffs, no Docker. An ask is
answered by a control, never by typing its id.

**Design language.** Sober and plain; the agent's face is the colour.
- Neutrals at chroma 0. The primary button is ink-filled, neutral. One accent marks changes; one error red. Agent
  faces carry the other colour on screen. Light and dark are designed, not inverted; every token passes the contrast audit.
- Each agent has an open-bot-avatar face, never an emoji identity: 40px in rows, 28px beside a message group's name in a group
  (a 1:1 chat names no one above its messages: the header says who),
  64px in the panel, 96px on the first-run screen. The face itself says what its agent does, as open-bot-avatar's states:
  working in a turn of its chat or in a routine's run apart from it, never for a coding session's work, which is not
  the agent thinking; thinking on the working line alone, beside its words, where its body gives way to three dots in
  its own colour; waiting, its head tilted and its eyes open on the owner, perking up now and then, while something waits on the owner
  (an agent at work beside an ask keeps working, and its row's words say the ask); a question for the owner, apart
  from a permission, gives way to a "?" for a moment and then waits so; failed, a "!" for a moment and then
  its own body slumped, eyes down, when its newest turn failed, until a turn answers or the owner writes; said, once a
  routine's run spoke: it celebrates once and rests until the owner reads it. What plays (the "?", the "!", the
  celebration) plays once for its news, not each time the face comes back on screen. Every face of an agent that shows
  what it does (its row, its tile, its chat's header, its panel, a group's stack) says the same at once: one function
  decides it. A look holds long enough to be seen, but what waits on the owner, a failure and the nod cut in at once.
  A face never jumps: it wakes out of its still drawing and, at rest, looks about for a moment and eases back into it.
  Glad is a mood on any look, for one beat, after what the owner did that the agent would be glad of: a yes of the
  owner's, with one nod, choosing its face, first run; never for its own words, which may be bad news. Where one large
  face is the subject of the screen (first run, the face picker) it follows the pointer. Paused routines dim it, and
  an agent
  with nothing going while its routines are paused dozes, eyes closed. Under reduced motion every
  face is a still drawing of its look. There is no disc or
  working icon. Each device picks one finish for every face, flat, fluffy or glass, kept on the device. A finish
  changes the body, never the eyes' shape: fluffy and glass draw flat's eye silhouette in every look and size, which
  the library does not offer, so the web build rewrites its socket module (web/scripts/flat-eyes.ts). In voice mode
  its states include listening, thinking and speaking. The owner's face choice also supplies the first agent's favicon and installed app icons.
- Surfaces: one hairline border, the card radius, no shadow; the composer alone casts one. One primary button per
  card; the rest are quiet. Cards from connections carry the service's logo, from shipped assets, never fetched.
- Geist for people, Geist Mono for machines; the scale as it stands; prose at the measure; numbers tabular.
- Motion says something changed or something is alive: the working line's faces move and entries fade in; reduced motion
  is honoured.
- A messaging app's density, not a dashboard's: 56px rows, bubbles, grouped messages, day separators, times on
  demand. Bubbles, never a flat transcript, because messages arrive out of turn.
- Copy is short, plain, second person; no exclamation marks; nothing counts, streaks or nags. An error names who,
  what and the fix ("The band's computer is off · Start Docker · Start it"), never the daemon's insides. A tap always
  says in words what it will do, and an answer the daemon refuses says so where it was given, in the words the daemon
  wrote for the owner, its buttons ready again; what a service said (a page, a stack) is the log's, never the owner's.
  That line is said of how the thing stood (its version, its pause, a look that could not read): once that moves on,
  the line is gone, and does not come back when it stands that way again.
  A model's failure: the store keeps what the provider said, so a transient one is retried and an overflow compacts;
  the owner reads banda's words wherever it leaves the daemon, naming a fix only where banda knows one (no key or
  sign-in is banda's own fact, recorded with the failed answer as it fails, so later credentials never reword it; a
  provider's text is never read for advice it cannot be sure of). That banda couldn't reach the provider (no response at
  all, none in time, or a proxy's 407) is read from the request and recorded with the failed answer as it fails, as a
  key's check reads it, never from the error's text, which words a network gone as it words a provider busy. The fix
  travels as a field of its own beside the words, so a screen with its own way for it (first run) never reads the
  sentence. Every screen that shows a run that failed (first run, a routine's row and trouble line, a member's notice in
  a group) reads what failed and its fix from the task that ran it, by how its input settled and its run's answer, never
  from the words a row kept, which an earlier release wrote as the provider said them; when the store keeps neither, it
  says only that it failed.
  An owner's message whose run had no model banda has leaves nothing in the chat to say why: the chat says it from how
  that message settled, naming no model (the agent's model today is not the one that run asked for), as the run ends
  and to a page opened later, until a later input or a run at work.
  The agent says when it is unsure, in words.
- shadcn and ai-elements first (`prompt-input`, `attachments`, `web-preview`, `avatar`, `command`, `sheet`, `drawer`,
  `sonner`), each taking the app's tokens and joining the specimen. The specimen is the app's index: each section says
  whether it is in the app, a proposal or an exploration, and which component it shows; it never shows a copy of one.
  Everything the app needs ships with it: fonts, icons and logos load from the daemon, never a third party, so opening
  the app tells no one anything.

## Agents
An agent file is frontmatter plus its personality. Its filename is its stable id; the owner sees its editable name
and face, never the id. The daemon mints a new agent's id from its name, and an id once an agent's is never another's:
a removed agent's id is still named by what it was in (a group, its chats, its grants), so a new agent, a proposed or
imported one, or a file the box writes never takes it. Every id the daemon mints for a thing the owner can remove (a
provider account, a server of the owner's, a coding agent the owner added) skips the ids the home still names the same
way: the usage ledger, the tiers' models, agent files and stored sessions. The one exception is a backend's first
account, its plain provider id: it is the backend's own, whatever credential it holds.

| Field | Meaning |
|---|---|
| `name`, `face` | its identity in the app: a name and a bounded, validated avatar definition with its colour |
| `state` | active or archived |
| `tier` | how hard its chat thinks |
| `model` | its model (`provider/model`), which no tier changes; else its chat's tier's |
| `connections` | the connections it may use, by name; which of their accounts is the owner's switch |

The body is its personality, a prompt section. Every direct agent chat gets the same base tools: the box, its files,
its browser, memory, routines, watches and the speaking tools, plus `message_agent`, `read_agent_chat`, `create_agent`,
`create_group` and `update_agent`. Group executions do not get these direct-chat tools.
What distinguishes agents is personality, connections, routines, watches and memory. An agent never gets a connection's
tools its file does not name. Enabled tools need not all be offered upfront: secondary tools are discovered on demand,
within the same authority. Discovery never grants access, and a previously discovered tool loses access when its
authority is revoked. A tool that asks the owner to accept something is named `propose_<what>`; a tool that acts
is a plain verb. The band is the agents' to shape: `create_agent` makes an agent, `update_agent` changes one and
`create_group` makes a group, each in the call itself, with no review; the chat draws a row that says what was done
and links to it, from the daemon's receipt, never from the call's words. An agent's words and settings are any
agent's to change: name, face, description, instructions, model (one the daemon has) and tier, its own or a peer's.
What the owner gives stays theirs by construction: a new agent has banda's base tools and no connection or
permission; a change keeps an agent's tools, connections, permissions and state; neither takes a tools list.
Agent files are still "before" files (see the workspace): the owner's own
edit is accepted by construction, in effect at once; a file written any other way (a command, a download, a harness)
waits for the owner as a card in the chat, since nothing checked what it changes, and `create_agent` never writes
over it. Nor does it take an id that was an agent's while anything of that agent is still here (its chat, its
permissions, its routines or watches, or the record of its removal): a new agent would inherit them unreviewed, so it
fails closed and the owner's sheet, which they review, is the way. An accepted change reaches
its chat at the next model boundary and deliberately starts its prompt cache cold.

The workspace starts with one agent, which is ordinary: renameable and archivable like any other, except
that the last active agent cannot be archived, since the app opens in a chat. The owner makes another from the sheet:
a face, a name, a personality, connections; nothing runs before the file is written. The owner never writes a
description: it is the personality's first sentence (the name while there is none), and the owner's edit of either
carries it along, unless it was written otherwise (an agent's, with `create_agent` or `update_agent`). The default face is the chat
bubble. The owner can choose a shape and colour or accept a generated candidate; generated geometry is data, validated
and previewed before acceptance, never code or markup from the box. The sheet designs one in place, from the owner's
description or the name alone, by an inference on the Balanced tier; it is the owner's pick, written with the file.

Archiving an agent stops its runs, pauses its routines and watches, ends its permissions and removes it from the band
and from groups' mentions. Its definition, chat, memory and artifacts remain; Settings lists it, to restore. Restoring
it shows its current connections for review; old permissions and paused routines and watches do not silently return.

The agent climbs a ladder before it asks the owner: what it already knows, a connection, a search, the browser, and
the owner last. **Pause routines** on an agent holds its routines and watches, and its face dims to say so; Pause
all routines, in Settings, holds every agent's. The owner's own messages always run. The daemon stops a chat's run when
asked (`POST /chats/<chat>/stop`), and in a group one member's work or everyone's (`POST /groups/<room>/stop`); the
app offers no Stop for a chat or a group; the browser's take-over and a harness session keep theirs (see The browser,
Harnesses).

Agents may send one another messages only from direct chats, through `message_agent`; the recipient gets a feed entry and a turn, and decides what to do. Each chat says a message went between them as a line ("X sent a message", "Messaged X"), and either line opens the exchange: what the two sent each other, from both direct chats, in order, at that message; the owner only reads there, and nothing else of either chat (their turns, their tools, the owner's words) is in it. A direct chat's prompt holds the roster: the band's other active agents, each as the id these tools take, the name the owner calls it and its description, cut short, and nothing else of its file; it follows the accepted files, so an agent made, renamed or archived changes it at the next request, and a group member's chat has its group's members instead. Another agent may read a bounded page of a direct chat through `read_agent_chat`. The read is untrusted data; tools, results and hidden group execution chats are not exposed. An agent makes an agent or a group, or changes an agent, with `create_agent`, `create_group` and `update_agent` (above): in effect in the call, the owner shown a row and its card, never asked. A home made before that may still hold a proposal card from the earlier `propose_*` tools, under an opaque id the daemon minted: the owner answers it, and only that applies it; their decision reaches the proposing agent as the daemon's notice in that chat, in the same commit as the decision: it starts no turn (the agent reads it at its next model request, in a run under way or else its next turn), and it is nobody's input, so it neither answers the owner nor counts as the owner writing.

**How hard it thinks is three words.** Quick, Balanced and Deep, never a model string: each provider the app knows maps
them to models of pi-ai's catalog, and Quick is the default, so it answers fast. Advanced names the provider in plain
words and lets the owner pick another (only one with a key is offered) or run one tier on another of its models; a
provider without presets runs the configured model on every tier. An agent's tier is set in its panel's About tab and
nowhere in the chat: the owner who wants depth says so in words. A run asks for its model at every request, so a change
takes effect between runs, never inside one.

**A provider has accounts.** The owner may connect several of one provider (two sign-ins, a personal key and a work
one), each named by the owner, and picks one account for the whole band, as they pick a provider. A provider's first
account is the provider itself; another thinks only with the credential connected for it, never with one from outside
banda, and leaves with its sign-in. The tiers are the provider's whichever account runs them, and what a run spends is
counted against the account it ran on. An account's name shows only once its provider has more than one.

**Every provider pi-ai supports is offered, and a server of the owner's.** Add a provider lists every one pi-ai
has with chat models, searchable, and the kinds of server an owner may run or reach. A built-in one signs in as pi-ai
signs it in: a key, a sign-in, or its cloud's own form (Cloudflare's account and gateway, Bedrock's profile, Vertex's
project, Azure's resource), whose fields answer pi-ai's own login and nothing else; never a generic address standing in
for a cloud's API. Its models are pi-ai's catalog, said to be a catalog: an account may not reach every one, and a plan
may price them otherwise; a provider whose list pi-ai can read from the provider itself refreshes it when the owner
asks. A server of the owner's speaks one of pi-ai's adapters that every request can be guarded on (chat completions,
the Responses API, Anthropic's and Mistral's), never Gemini's, which takes no guard; its kind (Ollama, LM Studio,
llama.cpp, vLLM, or one of those APIs) says where it listens and how it lists its models. Finding them is a route its
server documents, which runs no model: asked as the form opens for a server on this computer that takes no key, else
when the owner asks; nothing is promised free. What a route says of a model is the
server's word and is shown as such; a model of the same id in pi-ai's catalog is offered beside it and never taken on
its own, nor ever its price; whatever is still missing is asked only for a model the owner keeps. A model's context is
what the server runs it with, never the most the model takes (Ollama and LM Studio run far less unless told, and cut a
longer prompt silently, so the agent loses its instructions); it is at least banda's minimum, and the form says how to
raise it on that kind of server. A model that calls no tools is not offered. An answer's cap left unsaid is the
context, which pi-ai trims to the room each request leaves. Which models it keeps
and the one it starts on are two choices. Whether it charges per token is the owner's word, never a silent zero: no
per-token charge, or each kept model's rates; a server on the owner's computer or network is said, where they see and
can change it, to charge none. A provider without banda's preset starts on the one model the owner
picks, on every tier, until they refine one; a tier without a model names none, so a run fails rather than thinking
with another provider's model. Saving uses nothing: Use does, except at first run, where nothing thinks yet and saving is the pick. A server's definition is a typed file in the home,
outside the box and the store, written only through the owner's API and checked on every read, a file that does not
fit registering none; its key is a provider credential like any other and never comes back out; servers register
before the store opens, so a turn that ran on one resumes on it. Its address is a destination trusted with every
prompt: plain http is refused past the owner's own network, judged again by the address its name resolves to as each
request goes; credentials in the address, link-local addresses and clouds' metadata services are refused; a redirect is refused rather than followed, a keyless one sends no key in any header, a new address asks for
the key again, and an error is told without the key and in words from the request itself (its status, the network's
error), never guessed from its text. A check is one short request the owner asks for, told first where it goes and
that it may cost. A key for one of pi-ai's providers is checked as it is saved, by that same request with the key in it and before
anything is stored: a key the provider refuses is never saved, and the one saved before it stays; one it took is saved
and said to have answered, or to have refused the request, naming no cause banda cannot tell; one banda could not
reach the provider to ask about is saved unchecked, with Check beside it. What the request's status means in HTTP
comes first: a 401 refused the key, and a proxy's 407 never reached the provider; the rest is read as every model
failure is. That banda reached it is read from the request itself, never from the error's text. Saves, sign-ins and
sign-outs of one provider take turns, in the order pressed. A provider or model the band, an agent's file or a chat still runs on is not removed until the owner
moves them. "This computer" is the computer banda runs on, also on a phone.

**The face is never the trust.** Personality makes an agent pleasant; it does not make it safe. Trust lives in the
structural rules, and the warmth of an agent never softens an approval: the card that asks is the daemon's, plain, and
identical whoever the agent is.

## Groups
A group is made by the owner, who chooses its agents (any number, none at first, up to the limit Settings sets) and
alone adds or removes one; a group may lose its last member and wait for the next. Every participant is
equal; there is no coordinator. A message asks everyone unless it mentions one or more agents (`@name`), which narrows
it to them; each starts independently against the same shared history, and the members limit bounds the cost. With
nobody in it, a message asks nobody and stays for whoever joins. The composer
says so beneath the field ("To everyone · @ to pick one"). A mention, in the composer and in any message, shows as the
agent's face and name, a link that opens its chat. A member speaks only in the room: `message_group` posts its
words, files and artifacts (by id, each at its version then, once per run as in "Messages") there, and its other speaking tools act there (`ask_user` asks the owner in the room, `react` puts its
emoji on the owner's message its turn answers, `publish` shows its card); `message_user` and `propose_avatar` are not
offered in a group, and
`message_group` nowhere else. Its `ask` names the members whose work is needed, each starting a turn: its schema is an
enum of the group's other active members by the names the group shows, so a member can name nobody else, and with
nobody else there it has no `ask`. The enum follows the group at each member's turn. A name written with an @ in the
words asks that member too. Agents' asks are visible and bounded in depth, total turns and concurrency; the owner
sets the depth and the turns in Settings, for every group; past a bound
the message still posts, asking nobody, and says why. A lowered limit binds what comes next: a group already past it
keeps its members but takes no more. Each member keeps its own memory, permissions and browser; the
group gives them shared context, nothing else. Joining reveals the full history; leaving prevents future work but cannot
erase what the agent saw. The group's row sits in the band like an agent's; its panel lists its members.

Archiving a group takes it out of the band and stops what its members are doing there; it takes no message, starts no
turn and does not change until restored, and the room says when it was archived. Its history, members and their
execution chats remain; Settings lists it, to restore, and a restored group goes on where it was: nothing it was doing
comes back.

## Connections
A connection is how the band works with the owner's services without holding them. What banda ships is a definition
in its release (`shipped/connections/<name>.json`, checked against one schema): the service in plain words, a line
about it, where it is, how the daemon signs in (OAuth with PKCE, or by code where the server registers no clients, as
GitHub), the scopes it asks for and the access the owner chooses among, which tools only read and its objects. The
daemon reads them when it starts, and one that does not pass is left out and said in the log. The owner adds one with
a switch, a fact in the store: nothing is written to the workspace, and the definition in effect is the one this
banda ships, so nothing is ever updated: a new release takes effect at its first start, asking nothing, since the
owner updated banda themselves. Its version is the hash of what was read, and what binds to a connection binds to
that. A server the owner adds by its address is a record in the store, every tool asking first until they say it
reads; its version is a counter that moves with each change, and the reads they allow lie over its definition or over
one banda ships, kept by name across versions, never on a floor or a write the definition names. A server the owner
gives by its command is a record too (below). A shipped definition stands in front of a record under its name: the
record stays, shown as earlier, until the owner forgets it or adds it again under another name, and connecting the
shipped one ends it, said where its button is; a server an earlier version kept as a file is shown as earlier too. A
connection is first class in the UI (a logo and a name on every card, event and draft of its) and secondary in the
hierarchy: it lives inside agents' settings and the app's Settings, never as a screen of its own.
- **Servers run by their command.** The owner gives one as every MCP client takes it (`command`, `args`, `env`), and
  the daemon runs it on its computer with the owner's access: code outside the box, reaching the network without the
  proxy, able to read and change whatever the owner can, banda's home included. Its tools still ask first and its
  writes are drafts, but that says what the model may ask of it, not what the process does: adding one is trusting
  that code as the owner would by running it in a terminal, so nothing runs until the owner has read all of it and
  said run it. They read it on the computer banda runs on, never from a paired device: what it runs has the access
  of that computer's owner. What they read is what runs: the program and each argument on a line of its own, none cut
  short, none holding a line break, a control or an invisible character, the names of its variables, each once,
  every value that is not secret and every secret one that came in a pasted configuration (whoever wrote it chose
  it), and for a runner that fetches a package as it starts (`npx`, `uvx`), that it does; only a secret the owner
  typed stays hidden. A variable that changes what runs rather than what the server reads (the search path, the
  home, what an interpreter loads first, the libraries the loader links, the registry a package comes from and the
  configuration that names one, the folders its tools and caches live in, the program opened for a link, the proxy
  and the certificates a download trusts, banda's own) is never given: refused when it is added, and left out when
  it is started whatever a file says. It gets none of the daemon's variables but the few a command needs to be found
  and run, and its working folder is the owner's home, never one the box wrote.
  A value is a secret unless the owner says it is not: a secret is kept as credentials are
  (`auth/servers/<connection>/env.json`), never in the store, and is at least 8 characters, the one length every
  secret banda keeps is hidden at, exactly, from what a server answers, what its process says and every error, since
  a shorter one would hide text that is not it everywhere; a value that is not secret is part of the record, shown
  with the command and never hidden. An argument that would hold a secret (a password in a URL, a key after its flag)
  is refused, and names a variable as `${NAME}` instead, which the daemon fills from that variable as it starts the
  server. What its process says on stderr reaches the model only as foreign data, framed
  as its answers are. Its environment is bound to its record, not carried to another command: there is no edit, and
  removing it forgets the environment with it. One process serves each connection's calls; before it is spawned a
  marker is recorded under `run/mcp/` with the identity of the home that spawned it, and set in its environment, which what it
  starts inherits, so a start after a daemon of that home died kills what carries the marker, and the process group
  it recorded while a member is still the process it was. Any other record is left as it is, with nothing killed and
  the record not removed: another home's, copied with the folder, or one an earlier build wrote without a home, which
  cannot be told from a copy's. The record is the connection's own and is written over at its server's next start.
  Upgrading therefore orphans, once, a server that a crashed daemon of the earlier build left running and that ignores
  its stdin closing.
- **Accounts.** An account is one sign-in: `auth/connections/<connection>/<account>/` holds its credentials, bound to
  the URL they were given for, so a changed URL never carries them along. Its id is what the service calls the owner,
  read once after sign-in and shown ("@bandarra"). Each account has its own access: the definition's scopes are what a
  new account asks for, and the owner may pick others for one account from what the definition allows (its scopes and
  every scope its tools need), so a personal mailbox can read while a work one sends; what an account was given is what
  its credentials record, and a tool it was not given access for is refused in words before any request. Narrowing what
  the definition allows makes the accounts beyond it sign in again. A sign-in outlasts its access token where the server
  allows: one that names scopes (those the resource's metadata lists, or its file names; a 401's `scope` is not read)
  also asks for `offline_access` when the authorization server's or the resource's metadata lists it, never as one of the
  account's scopes; one that names none asks for none, so the server's default grant is never narrowed. Each refresh
  token the server rotates in replaces the one spent, which is never sent again. One that ran out with nothing to renew
  it says so and signs in again when the owner asks, never on
  its own. A sign-in is over when the service says its credentials are bad with nothing left to renew them
  (`invalid_token` in its 401's Bearer challenge, RFC 6750, or its own protocol's code; at once when it has no refresh
  token, as GitHub's, else once a refresh renewed them and the service says the same of what it gave), or the token endpoint refuses its refresh token for good (`invalid_grant` on the 400 the protocol
  carries it on): its refresh token is dropped from what is kept and its access token run out, in the file's own
  shape, and nothing is sent with what is dead again, not even to close the session it was refused in. The challenge
  is read as its grammar (RFC 9110 §11.6.1), never as text to search. A 401 that does not say so (a proxy's page, a challenge with no
  `invalid_token`) ends nothing: the call failed and the sign-in stands; a scope challenge says the access it needs, naming only scopes the
  connection's file or its authorization server names. A
  key the service says is bad is not sent again, and needs a new key. A token endpoint that cannot be reached changes
  nothing, and is a failure to reach; one that answers another refusal says the sign-in ran out. That an account must sign in again is one fact, read from
  its credentials each time it is asked and kept nowhere else: Connections, the chat's refusal, a watch's row and an
  object's card say it in one sentence ("GitHub needs a new sign-in", "… a new key") with one act ("Sign in again",
  "Give a new key"), and stop the moment the owner signs in. A card read before then stays, dated as an old reading,
  with the sentence and the act beneath it.
  The owner signs in another at any time; signing out forgets the
  credentials and switches the account off for every agent. Credentials never reach the
  box, a prompt, an entry, the store or a log; what a server echoes of one is hidden.
- **One flow everywhere: enable, sign in, done.** From an agent's panel (Permissions), from Settings, or from a card the agent
  sends when it needs a service it lacks ("Connect GitHub?"): a tap starts the sign-in (a redirect that comes back to
  the daemon's loopback callback, where the state names one sign-in, once; or a code the card shows, with Copy code
  and Open GitHub as separate controls, the card alive in the chat so a phone can come back to it), the daemon sees
  the grant, the card says done ("Signed in as @bandarra · on for Mara"), and the account is on for that agent. A
  sign-in that did not finish says why and offers Try again; one that signs in an account already known says so
  ("That's @bandarra, already connected · switched on for Mara"). Cancelling a sign-in in banda only stops
  waiting for it: it never claims to cancel one open at the service. When an account exists, a second agent's card is one
  tap and no sign-in: "Let Mara use GitHub as @bandarra?". From then on reads run freely; a write is a draft. The
  agent is never asked for permission to use a connection it has: the draft is the only ask.
- **What is offered is what was listed.** On connecting, the daemon lists the server's tools and keeps them in the
  store for that version of the connection; the model is offered exactly those, under stable names
  (`<connection>__<tool>`). A tool the server adds later waits switched off. For a connection banda ships a tool its
  definition names comes with the release, switched on, and one it does not name waits switched off at every listing,
  whatever the version; the owner's switches stay by name across versions.
- **A read runs, a write is a draft.** A read runs when called, and its answer comes back framed as foreign data. A
  tool that runs many routes may read for some exact arguments only, `tool(arg=value)` in the file; any other call of
  it is a write. Every other tool is a write: a draft the owner approves, run once as approved; one the file puts on
  the floor asks every time.
- **Tools and accounts.** One tool set per connection. When an agent has more than one account of it, the daemon adds
  a required `account` parameter to each tool and names the accounts in the description; with one, nothing is added.
  Objects, events, drafts and permissions carry their account; a permission binds one account and never covers
  another. A draft may edit its text, never its acting account. Nothing is on by default: an agent gets an account
  when the owner switches it on. Signing in again as the same identity keeps the owner's standing permissions for
  that agent and account. A permission belongs to the accepted tool: removing it or replacing its definition ends
  that permission and prevents its pending drafts from running. Switching a listed tool off and on keeps its
  permissions. Replacing a sign-in does not lend its authority to a draft prepared under the old one.
- **Switches and settings.** The owner switches any tool off, signs an account out or removes a connection from
  Settings. Whether a tool is in effect is checked in the commit that starts each call, so one taken back is refused
  even mid-run, a write waiting for approval included. Each tool has a kind, said by its definition, by the owner, by
  the server's own annotations, or by nobody, and then it is unknown and asks; banda never guesses one. The owner
  sets each tool in a connection's details: Allow or Ask on a read, Ask or Always ask on a write, Always ask on the
  floor, Off on any. Ask and Always ask apply to an agent's calls. Off also stops what the tool reads for: a card
  that needs it says it is unavailable and why, and a watch stays alive, makes no call and tells nothing until the
  tool is back on, when its next look starts it over, so the resume is not a change. A connection only narrows: a setting never lets a known write run unasked, and the store holds
  only what narrows. A setting that puts a tool on the floor applies in the same commit, so a permission given before
  does not cover it. A stale view changes nothing: each change names the version the owner saw. A connection's tools,
  accounts, agents and what it draws are checked and changed in its details, the same component as the review on adding it.

**Objects.** An object is a thing in a connection the owner recognises. In the owner's words, a recognised link is a
compact inline reference: the service's icon, the object's type icon and its linked title, aligned with the owner's
words, without metadata or a repeated card beneath it.
Unknown or unreadable references stay links. In the agent's text, recognised links unfurl as cards beneath the text,
once per message, a few at most; the rest stay links. In a draft, the card shows what a write will do to it ("Comment on banda#34", the comment
beneath, Approve, Edit, Decline). The card is the daemon's rendering of a reading the daemon made with the account's
credentials, for the owner's eyes: the model never sees what a card shows unless it read the object itself with its
tool. Readings are kept in the store by (connection, account, object), bounded, with their time; a card refreshes on tap
and says "as of 10:42" only when its reading is over an hour old. Refresh and reading details stay out of the prose,
behind the card's actions; an approval still names its acting account plainly. Long metadata stays compact, with its
full value available in details. A notification is drawn as the thing it is about.
Unfurls are few per message and never retried in a loop, so a chatty model cannot make the daemon hammer a service. A
reference names the object its URL opens, not a different object found before normalizing the URL. Equivalent names
share a reading only under the connection's declared identity rules; an object may be named by words (a search, by
its query), percent-encoded in its address and said plainly in its name. A connection declares its objects as data,
never code: for each kind, the URL and id shapes that name it, the read that
fetches it (a tool and how its arguments come from the match), the fields the card shows, the writes that act on it,
by tool, and how it is followed ("Watches"). Every object in every state is in the specimen, light and dark, both
widths.

**Harnesses.** A harness is a connection that does work rather than reads: a coding agent on the owner's computer,
spoken to over ACP, with the daemon as its client. It sits on Connections and in each agent's Access beside the
services, connected in the owner's code folder (any folder but `/` or one above the home; where code usually lives is suggested); that folder
is its account, and the owner turns it on per agent. It selects the starting project, not a sandbox: the harness runs
with the owner's host access and its own permissions, stated before enabling it. Harness execution is available only
on platforms where banda supervises its process tree (macOS and Linux). Each session works in a project the agent names: a git repository
inside that folder, by its path from there, or the folder itself when it is one (a folder of projects, the home among
them, never is). Never outside it (symlinks resolved), never through a
hidden folder, never a folder that is not a repository, so the home as the code folder never makes `~/.ssh` a project;
naming one that is not there answers with those that are.
- **What runs is the owner's.** A harness is a file banda ships (a bundled adapter, or a command on the PATH, offered
  only when installed) or a command line the owner typed. Never a file the box wrote: the daemon runs it on the
  owner's computer, outside the box. It runs under banda's supervisor, which watches every process group below it
  (a harness may run each command detached, in a group of its own) and kills them all when its session ends or the
  daemon dies; a later daemon uses the session marker and groups still anchored by a recorded process identity; a reused group number
  alone never authorizes a kill, nor does a record that another home's daemon wrote: a copied store (a fork) names processes that
  are not its own.
- **A session belongs to the home that opened it.** A home's identity is read from its folder and never written: its
  inode and birth time, or its device and inode where no birth time can be trusted. Which of the two is decided once,
  in the home's store, at its first start, after the store's own files are in the folder. A birth time that is 0, or
  equal to the change time, is not trusted: that is what a file system without birth times reports. A copy of the
  folder carries the decision with its store and has other values: a fork, a backup restored beside the original, on
  another computer or (in the birth form) in its place, a `cp -a`, a copy moved back in place. A move within its volume, a link, or (in the birth form) its volume mounted again keeps
  the identity. Known limits:
  - A copy made below the file system keeps the identity, so it is taken for the home itself: a clone of the whole
    volume, a cloned machine, a Docker image's directory.
  - Where no birth time is in the identity, the inode number alone tells the folders of one volume apart, and a file
    system gives a freed number out again. A backup restored in place of a home that was deleted can get the number
    the home had, and is then taken for that home.
  - On APFS, setting the folder's times to an older date (`touch -t`) moves its birth time, so the home reads as
    another from then on.
  - A home in the device form reads as another if its volume is numbered anew when mounted again (some removable
    disks). A home is in the device form though its file system has birth times when its folder's birth and last
    change fell in one tick of that file system's clock as the form was decided: a new home on a file system that
    counts in seconds (HFS+).
  - A home in the birth form copied to a file system without birth times reads what that system reports in place of
    one. Where that is 0 (Linux with statx), its identity stays the same and is the inode number alone, as in the
    second limit. Where that is the folder's change time (without statx), it reads another identity at each change
    of its folder.

  All but the first two fail safe: what the home left running is not killed, and native resume is lost. Each session
  records its home's identity when it begins. A daemon never starts, kills or follows up natively on a session that
  another home opened. It ends the session failed, saying it was started by banda in another home, without
  touching the computer and without waking its agent, which would take the work up again. A follow-up opens a new
  session with a recap, never the harness's own session, which is live in the source. Earlier builds recorded a
  session's home as its path, when its harness launched, and dropped it when the session ended. A session with this
  home's path is its own, and takes the identity; a backup of that era restored at the same path counts as its own,
  once. A session with none, never launched or ended, is no home's: it is not started, and a follow-up opens a new
  session with a recap.
- **The agent knows what it has.** It gets a tool per harness turned on for it (`harness__claude_code(prompt,
  project?, session?)`), whose description says where it works and the projects there, rebuilt when that changes.
  A call starts a session at once and answers with its number. Given an earlier `session`, it follows up: a running
  one takes the prompt as a note after its current step; an ended one goes on in a new session that reopens the
  harness's own (`session/resume` with nothing replayed, else `session/load` with its replayed history left out), else
  starts fresh with a summary of what the earlier one did.
  Both the owner and the agent see which happened. Each continuation checks the currently connected folder and agent
  access; changing either stops the affected work, including notes and approvals not yet sent.
  `harness__sessions` shows the agent its sessions (others' are not its to see), and `harness__stop` stops one, as
  the owner's Stop does.
- **The agent starts it; the harness asks.** A session starts with no draft. What reaches the owner is the harness's own asks: its mode is set before anything is sent, where the
  file names one, so it asks for what the owner would want asked (Claude Code: commands, and anything outside the
  folder); otherwise its own settings decide, and the connect card says which. The connect card says the agent can
  start it without asking. Only an unambiguous one-time choice is answered, and the harness's exact option is what is
  answered; the buttons speak banda's words, the same whatever the harness: the ask is named by what it does, approval
  by its verb, refusal by what will not happen (Don't run, Don't change, Don't open, Don't allow). "Always allow" is never answered: it would
  write a rule into the owner's own settings. Asks are reviewed whole, one at a time: the oldest in full, the rest
  folded to a line each until opened, and a folded ask cannot be approved; there is no approve-all. What is open is
  the owner's choice by id plus always the oldest, so an ask resolving elsewhere moves no other card; a card's
  buttons rest a moment after it appears or moves, so a click aimed at one never lands on another. A long command or
  diff is shown whole in a window that scrolls, never folded behind "Read more": what is approved is seen in full. A request too large to show in full is refused, never shortened for approval;
  an unsupported permission mode stops the session before work is sent. The device notification for an open ask says
  the harness and the kind of thing asked, never the command, the path or the project's name.
- **A session is live in the chat.** One chat shows a session, and the daemon says which: the chat a routine's run
  speaks in when a run started it (as the run's approvals are shown there), else the conversation it started in. That
  chat's row counts its asks, its header counts it, and its feed draws its card, once: a run's session under the run's
  line, never again in the run's box; one whose call or line the feed does not hold (on an earlier page) last, still
  answerable.
  It is drawn in the call's place: one line for its current step, in the owner's
  words where they exist, and only a single plain command earns them (a command loses its `cd … &&` throat-clearing,
  a simple search or read is said as such, a path reads from the project only when anchored at the project's own
  folder); a chain, a pipe, a redirection or a substitution shows the command whole, so a quiet verb never fronts a
  second command, truncated in the middle so head and tail both read. What the harness waits on is said by the kind of
  thing asked ("Waiting on you: run a command"), and an answered ask the same way ("You allowed: run a command"),
  never with the command or the path: a folded line never shows a command in part, so a cut can never hide its middle;
  the command shows whole only on the ask's card and in the sheet's row once opened. The card names the harness and the
  project; the session's number and full path belong to the sheet's detail, not the card. Its state is said in words
  ("Working 1:48", "Working in background 2:05", "Waiting on you", "Took 0:03", "Stopped", "Interrupted", "Failed") and announced to a screen
  reader when it changes, never colour alone. The owner's notes live behind "Add a note" and show on the card with
  whether each was taken; Stop and the step line's own target (and "Steps", the touch target the line repeats) open
  what it does. Every step lives in a sheet, each folded to its one line until opened: it opens at the newest step and
  follows the end while the session streams, stops following when the owner scrolls up and offers "Jump to latest"
  back; a step that arrives while it is open never arrives expanded, and opening one never jumps the view. Each ask
  is a card under the session's; several may be
  open at once, and each lives as long as the harness's process. The header shows delegated work from its recorded state
  as a count of its sessions that opens their activity (several have a picker), and the count's name says when one
  waits on the owner; nothing is said beneath the chat's name, of a session's work or of its asks, so the name never
  moves as an ask opens and is answered. Stop answers them all, and before the ask was sent,
  stops it from being sent. The owner steers in their own words: a note is sent to the harness as a
  prompt it takes after its current step. Over v2, Stop closes the session first (`session/close`): a cancel stops only
  the foreground, and Claude Code's background command outlives it while a close ends it (recorded). A close not
  answered within seconds falls back to cancelling the turn and each piece of work the harness lists running in the
  background (its own cancel for a command, a tool call or a subagent; work with no cancel of its own ends the session
  at once); over v1, Stop cancels the turn. A harness that has not ended within seconds is ended, with all it started. Stop acts at once, with no
  confirmation: a stopped session keeps its record, and the agent can follow it up (native resume where the harness
  supports it, otherwise a fresh session handed a summary of what happened). A follow-up takes up the conversation,
  not the work Stop ended: a background command or a subagent it stopped is not running again until the harness starts it again.
- **Unless stopped, a session ends on what the harness says; one bounded wait is the only clock.** A turn's end is not the session's: Claude Code ends a
  turn while a background command, a monitor or a subagent it started runs on. Over ACP v2 (spoken to an agent that
  answers 2 in v2's shape, with `info`; v1 otherwise) a prompt is answered once the harness took it in, its foreground is reported as states, and
  a harness that reports background work lists all of it on each: left out is "not reported", never "nothing runs".
  A session is live while any prompt is not yet taken in or its run not over, an ask is open, its foreground is not
  idle or its list names work; its card says "Working in background" once only the list holds it, and its agent hears
  nothing until it ends. It ends done only when every prompt's run is over, no ask is open, its foreground is idle and
  its list is reported empty. A harness that does not report the list (every v1 harness, and a v2 one that leaves it
  out) ends closed when the rest holds: its turn is over, but whether all it started had finished is not known, so
  banda stops whatever is left, says so on the card and in its agent's wake, and never calls it done. A list left out
  after one that named work leaves that list standing (the work may still run, so it is not killed); after an empty
  one it is unknown again. An ask the harness withdraws leaves the owner's view. A piece of work a list drops is ended
  with the final status the harness sent first, or with none said, never taken for completed.
- **A session done on evidence settles for the harness's own follow-up.** Claude Code answers background work that
  ended after its turn with a run of its own, and claude-agent-acp reports that run only once the list is empty and the
  run's first message is written; no frame says one is coming. So a session done on evidence whose background work
  ended while its turn was over is held, its process alive, for `SETTLE_MS` (15 s: the recorded follow-ups came 1.1 to
  2.2 s after the list emptied, and a bound well past them keeps a slower model's first message without holding every
  session); its card says "Finishing". Work of its own in that time (a run, a list naming work, an ask) is a follow-up in the
  same session, on the same card, which then says "followed up"; the wait passing quiet ends it done. A note the owner or
  its agent sends meanwhile ends the wait as ordinary work, never counted as the harness going on by itself.
  `FOLLOW_UPS_MAX` (3) bounds a harness that keeps answering itself: past it, it ends done at its next quiet. A
  session whose work never ended past its turn, or that ends closed, does not wait. Its agent wakes once, at the real
  end; Stop ends a settling session as any other; a restart that finds one settling ends it done (only a follow-up
  it may have started is lost; stopped, when Stop had been asked for), never interrupted. Both bounds are constants,
  not settings.
- **Once, and then the agent hears.** The ask is sent at most once: a restart after it was sent ends the session
  interrupted, never sends it again, and a session whose task ended without ending it ends failed. Either way, and
  when the harness finishes, its agent wakes once with what was done, fenced as foreign data: how it ended, what it
  said (in full at the end, a line for each earlier turn), the files and lines it changed, the commands it ran, and
  the owner's notes and answers to its asks, so its report never contradicts what the owner did; bounded, the least
  needed cut first. It tells the owner in its own words. Steps are kept in the store, bounded, with files named from the project; lines added and removed are shown only
  when the harness said, never a made-up zero. A disconnect stops the sessions running there.

## Messages
The speaking tools are the only path from an agent to a person, one tool per act: `message_user` sends words in its
own chats (a group member posts with `message_group` instead, "Groups"), `ask_user` asks and waits, `react` puts an
emoji on the owner's message, `publish` puts a file in the Library, `connect` offers a connection's card, and
`propose_avatar` offers a face (direct chats only). Each but the words works in both venues: in a group member's chat
it acts in the room. Every chat gets them whatever its file lists; `connect` and `propose_avatar` load on demand. A
run's final text is its working notes: kept in the chat, in the raw transcript, never sent. **The owner is always
answered**: a run answering the owner (the newest input in its chat is theirs, a message or a steer) ends in an act
toward them since they last acted there: a speaking call that went through (words, a question, a reaction when
nothing needs saying, a publish), or a message to another agent that went through, which hands the ask on. A run that
settles without one is nudged: the daemon queues its own words into the chat ("you ended without answering the
owner…"), part of the same task and not shown as the owner's, once; a run that still has not acted leaves a notice in
the chat, "<name> didn't answer.", so the owner never meets silence. A run that failed or was stopped is told as such,
never nudged; a newer input of the owner's already queued is the one the next run answers, so it is not nudged
either. In a group the same holds for a member's turn that an owner's message asked for: it ends in a speaking call
that went through in the room, or it is nudged once in the group's words, and then the room says "<name> didn't
answer". Routines' and watches' runs and a member's turn another member asked for may stay silent. What a message
carries:
- **text**, markdown; a link the daemon recognises as an object draws its card beneath. An artifact is named in the
  words by a link to its id, `[words](artifact:<id>)`: checked against the Library before anything is sent like
  `artifacts`, it is drawn inline as the artifact's icon and its title in the Library, never the words written (only
  the model wrote them), a link that opens it; it draws no card, and beside a card the same message shows, each is
  drawn. One the Library no longer holds, or a link in that scheme that names no id, is its words, marked
  unavailable, opening nothing. The daemon reads the links with the parser the app draws with (CommonMark and GFM),
  so what it checks is what is drawn: a reference, an entity or an escape counts, code does not; an artifact in an
  image or in raw HTML is refused. A file's name or path in the words shows the owner nothing: what they see of an
  artifact is its card or this link. The call's result says which they see, a card left out as already drawn in the
  run included, naming by title only this chat's artifacts (another's by its id, as the refusal lists them).
  A source is cited by a numbered note, written as a footnote: `[^1]` after the claim, `[^1]: <address>` as the
  note. The model only points. Before the message is sent the daemon checks each note's address, read with that
  same parser, against what the chat read: the results a `web_search` of it returned and the pages a `web_fetch` of
  it read, a bounded stretch of its newest entries back, so an answer cites what an earlier run read without
  reading it again and never what another chat read. A note that passes is a **citation**, in the shape the app's
  inline citation takes, and everything it holds is the read's: its number as written, a title (the engine's or the
  page's, else the address's host), the address as the read gave it (where a fetch ended), a description (the
  engine's snippet, or what the page's head says of it), its host, and whether a search or a fetch brought it; the
  words as one line of text, never markup. None of it is the model's words: only the model wrote them, and they
  could name one page and describe another. A search's results are read back from its stored result, which the
  daemon wrote; a fetch says in its result's details what it read, apart from its text, which is the page's and
  could claim a read of its own. A fetch is the box's curl, so it is as true as the box: the request runs the
  system's programs by path, never one the agent installed, but an agent with code in its box still controls what
  its box sees, and only a record of the egress proxy, outside the box, would prove the read. Any other note stays
  the footnote it is, its link an ordinary one: an address the chat did not read, a note that is not a plain small
  number, a definition that links no address or more than one, a note or a definition in code or in raw HTML; a
  message carries a bounded number of citations, the first its words use. Two addresses are one page without
  their tracking parameters and their fragment, unless the fragment is a route (`#/…`, `#!…`), which names another
  view of a page that routes by it; the scheme, the host and the port as a URL parser reads them, and nothing else
  folded; a fetch answers to the address it was asked as and to the one a redirect ended at. A citation says the
  chat read the page, not that the page says what the claim does. The citations are kept in the result of the
  message's call, whatever becomes of a question it asked, so an old message shows what it was sent with, and the
  words go out as written: a shell that knows no citation shows footnotes;
- **file**: a path in the box, sent as an attachment and shown inline where it can be;
- **artifacts**: ids of artifacts in the Library (`publish` returns its id), each drawn as its card at the version
  current when it was sent; an id the Library does not hold is refused before anything is sent. An artifact is shown
  once per run: a card a `publish` of the same run (since its chat's last input: the owner's words, another agent's
  message, a wake, a watch's change) already drew at that very version is not drawn again, while the same version in a
  later run, or another version, is its own card. Derived when the chat is drawn, from the store's facts (the
  message's version, the version each publish made, the order of entries), so history draws what live did;
- **view**: a live view of something in the box (the browser's page).

The other acts: **question** (`ask_user`): choices, a form or free text; the call opens a Wait and returns its answer;
in a group, options alone. **reaction** (`react`): one emoji on the owner's message the run answers; alone, it is the
whole reply ("got it"). A routine's or a watch's run answers no one's message, so it has none. **artifact**
(`publish`): a path in the box published as its next version (see "The app"), a card in the app, where the call
was made (a chat, a group's room); it returns the id, the version and whether the bytes were already the newest's.

A call returns once its message is delivered, or with why it was not; a question returns its answer. Calls in one
round run one after another, so messages go in the order the model wrote them. A message is sent by the tool's own
task in two phases: memoize the payload, send it, memoize the sent id. Sends are at-least-once: a transient failure
sleeps and retries the same bytes, so a client gone for hours delays messages and loses none; a permanent one, or too
many attempts, fails the call and leaves a notice. Messages to one origin go in order.

**Drafts.** An effect that leaves the box is never a message the agent sends: its tool stores the whole effect as a
draft, opens an approval Wait, and blocks. The daemon renders the draft, never the model: the card shows exactly what
will run, on its object where it has one, and the owner may edit a draft's text before approving it, which binds the
edited bytes. Approved, the daemon runs the stored draft once and the tool returns its result; declined, the tool
returns that. What the owner may edit is what the agent wrote for a person or as its own instructions (a comment, a
review, an issue's or a pull request's title and description, a merge's commit message, an agent's description and
personality, what a routine asks and when), never an order for a machine (a held request, a coding agent's command
or diff), which runs exactly as stored or not at all, nor an argument that names what a write acts on or picks its
verb. Edited text reads as the owner's on the card ("Edited by you"), and the agent is told which text the owner
changed. Outgoing messages on the owner's behalf (an email, a comment) are always drafts. Wait ids never reach the
model.

**Permissions.** An approval can be given with a scope: this once, for this task, for an hour, always. A permission is
stored; an effect within an open permission runs without asking and is listed in the activity log, and the owner revokes
a permission from the agent's panel. A permission belongs to one known agent and one account, and covers that agent's
chats. "For this task" also binds the chat and its input. Without a known agent, no permission covers a call. Below every
permission sits a floor no permission covers: money, credentials and account changes, and anything that sends private
data to a recipient the owner has not approved, ask every time. A tool declares its floor class and the daemon enforces
it: a draft on the floor offers no permission, a permission asked for it is refused, and no permission covers it. A
permission binds one tool and the values of the arguments the tool names (by default all but the free text the owner
may edit, such as a comment's body; text a tool says stays bound, such as a title, it binds as the owner approved it):
a later call is within it only with exactly those values. "For this task" lasts while the run answers the same
input, so the owner's next message ends it. An effect checks its permission in the commit that records its start, so a
revoked permission covers nothing after it. The daemon offers at most one scope on a card, the task's where it applies,
worded as its consequence ("Don't ask again for this task"); every other scope is granted from the agent's permissions;
an answer giving a scope it did not offer is refused. Nothing is asked twice: a permission answers, in the commit that
gives it, the open asks it covers, and an ask a permission covers by the time it opens is answered by it.

## Routines
- **Routines are files**: the `schedule` tool and the app write them like any other workspace file, and
  the accepted file is what runs; the store holds each routine's id, where its file is, and its task (its next due
  time, its runs). A promise
  the agent makes ("I'll check tomorrow") is a routine or a Wait, so it is kept whether or not the model remembers it.
  A routine that stalls or fails is itself news, told once while it keeps failing the same way.
- **A routine belongs to one agent and speaks in that agent's chat, but runs apart from it.** The agent writes one
  (a card in its chat the owner accepts) or the owner does from the panel, in effect at once. A `schedule` call is
  that card, never a tool row.
- **A routine's folder says whose it is.** An agent's own routines are in its folder, `agents/<agent>/routines/`
  (its id, never its display name), and whose they are is that folder; `schedule` and the panel write only there. A
  routine in the shared `routines/` belongs to the agent the store recorded for it, else the lead. Two agents'
  routines of one name, and a shared one of it, are separate routines. Writing the same name again changes the
  writer's own. A shared routine is never moved into an agent's folder by guessing whose it is.
- **A routine's id is the store's, and says nothing.** The store mints it once, in the commit that first knows the
  routine (a `schedule` call, the owner making one, a file found in the box), and its record alone joins it to a
  file. The id names the routine everywhere: the store, its task, its wakes, its card, the API, its history. It is
  opaque: no folder, name or agent is read out of one and no path is built from one, in the daemon or in an app, so
  where routine files live can change and no id does. An id never changes once given, whatever its shape (one from a
  build where ids were a file's place, `<agent>/<name>`, is as opaque as any). An id once a routine's is never
  another's, as an agent's is not: a file at a path the store knows no routine for is a new routine, and so is one
  written at the path of a routine the owner removed, which takes nothing of the removed one's (its pause, its runs,
  whose it was); the removed one's record stays, marked removed, for what is still named by its id. What the store
  holds of what the box wrote is bounded by what the box holds: a record that only a box file made, nothing allowed or
  written under its id, goes once its file is gone. A file renamed or moved by hand is a
  new routine unless the owner allows it as a move: while a routine's file is gone from the box and exactly one new
  file there, which the store knows nothing of yet, would run as the same agent, its card asks to move that routine,
  and allowed, the routine keeps its id, and with it its runs, allowed versions and pause; what runs is the moved file,
  as any change. Nothing resolves a bare name to
  whichever routine exists: an action names its routine by id in its path, and a bare name from a client below API 1
  (see "Clients") is an older app's, refused with what to do. An action on a routine that is nowhere is an error,
  never a quiet success.
- **A routine's card says what runs.** Whoever wrote the file, the card says who asks (the chat's agent) and whom it
  runs as (its folder's agent, or a shared one's), and whether it is that agent's own or shared; allowing it allows
  exactly that. Writing into another agent's folder is a request like any other change of a "before" file, the
  owner's to allow: no agent gains another's by writing there. A folder that names no active agent runs nothing. An
  agent's own routine and a shared one of its name that wake the same agent both run, and the tool, the card and the
  panel say so. A routine's folders are folders, never links: a linked one is read as nothing and written through by
  no tool.
- **Each run starts fresh**: a conversation of its own, started as its agent (instructions, memory, connections,
  permissions), holding the wake and nothing of the chat's history. The chat's length never reaches a run, and a run's
  work never reaches the chat; only what it sends does. Its usage is its own, counted per routine. What a run started
  that ends after it (a coding agent's session) is told to the run, which takes another turn in its own conversation
  while its agent still runs it.
- **A wake is an event in the chat**: a line with the routine's name and when it fired, and then what the run sent
  as the agent's message, which the chat's model also reads at its next turn. The whole line opens its run beneath it,
  in a box of its own within the chat: the run's conversation as a chat draws one, the routine's words as the owner's
  message, read only when the owner opens it and as it is then, and a way to the routine itself. A wake draws its line only when the run
  spoke to the owner (it sent something, it failed, or a coding session it started asked them), so a quiet run leaves
  no trace in the chat, and what the owner answered leads to what it did (a home from before runs had conversations of
  their own holds a line for each run in the chat: one followed by nothing the owner reads is not drawn). A run that failed, stalled or ran the most it
  may today draws an error line and marks the chat unread; a routine its run ended draws a plain line with why, which
  marks it unread too. The panel's row says the rest ("last ran 8:00, nothing to
  say").
- **The owner's own edits take effect at once**: when a routine runs (picked from presets, or a cron line), pausing and
  deleting. A change rewrites only that line of the file, bound to the version the owner saw; the store accepts it
  first and notes that the box still needs it, so a restart between the two finishes the box's copy, and an edit over
  a change the box made is refused until that change is answered. **Run now** is one wake beside the schedule, which it
  leaves as it was, once per click; like a due time, it waits while the routine's last run still goes.
- **Wakes** (an owner's message, a routine, a watch's change, a finished wait, a mention in a group) go into the
  chat's queue, deduplicated.
- **Due times.** A routine fires once per due time, in the commit that records the time as fired; due times missed
  while the daemon was down or paused come together as one wake. A routine whose last run still goes skips its turn.
- **A time is on someone's wall**: `at` and `cron` are read in the routine file's `zone` (an IANA name), which the
  agent gives for the place the owner means and the panel gives as the owner's browser's; without one, the daemon's
  computer's. Its words always say whose wall ("Weekdays at 08:00, Lisbon time").
- **Runs a day** are per routine (`runs_a_day` in its file); one that runs that many times in a day pauses alone and
  says so.
- **A routine that follows something with an end is ended by its run.** Following an object of a connection until it
  changes (a pull request, an issue, a CI run, a thread, a file) is a watch, which ends on its own, and `schedule`
  says so. A routine that follows something else with an end is ended by its run once that end has come (merged,
  closed, shipped, the date passed), with `end_routine` and why in one sentence; a run that only has nothing to say
  ends nothing. Every wake says so. Only a routine's run is offered the tool, and it ends only the routine that run is
  for: no chat ends one, and no run ends another. It takes effect at once, unasked, since it only stops spending and
  Resume undoes it. Its line in the chat, with why, is what tells the owner: the run says nothing else. The file stays
  as it is: the routine is held, marked as ended by its run, distinct from a pause by the owner or by its runs a day,
  and its row says so. Two things bring it back: Resume, or a new version the agent wrote that the owner allows (a new
  ask); the owner's own edit of it in the panel leaves it ended, as it leaves a paused one paused.

## Watches
A watch follows one object outside, through a connection, and wakes its agent when it changes: a pull request until
it merges, an issue until it closes, a mailbox for what matters. A routine's trigger is a time on someone's wall and
a Wait blocks a tool call; a watch's trigger is the world, and the world ends it. Like a routine, it is kept whether
or not the model remembers it.
- **Watches are files**: an agent's own in its folder, `agents/<agent>/watches/<name>.md`, written by the `watch` tool (a card in its agent's chat the owner
  accepts: "Follow banda#142 until merged?") or by the owner from an object's card or the panel, in effect at once;
  the accepted file is what runs. The file names the object (a link the connection recognises), the account it looks
  with and what ends it; its body says what matters and what to do about it, words the agent gets at every wake. The
  store holds the watch's id, where its file is, and its task: its reading, its health and its wakes.
- **A watch is what it follows, never what it is called.** Its identity is its agent, the connection, the object as
  that connection canonically names it (a link, an id and the canonical words for one object are one) and the account
  it looks with, resolved (named or the agent's one, by the service's id for it, never a credential). Its file's name is
  its connection and kind and a hash of that identity, nothing a label or card says, so the same object again is the
  same file, changed, and any other is another, however alike or changed their words. One agent's watch on an object as one
  account is found among its files in effect and waiting by what each actually follows, never by its name, a shared one
  included, so asking again never makes a second; a file that follows something else is never written over, by the
  tool or the owner's follow, whatever its name; a
  file that comes to follow another object or account starts from a fresh baseline, never a cursor on another's
  readings. A watch in an agent's folder is that agent's; a shared one is the agent the store recorded for it, else
  the lead, and is never moved by guessing. A change in a folder its agent's `watch` tool did not write (a command,
  another agent writing there) is shown as nobody's ask, though allowing it wakes that agent, and one that would follow
  another object or account names what it follows now and what it would; a card says who asks and
  whom it wakes, own or shared, and answers only the bytes it showed. A folder that names no active agent wakes
  nobody: allowing a watch there is refused. A watch's folders are folders, never links: a linked one is read as
  nothing and written through by no tool. Two live watches of one agent on one object as one account each say so.
- **A watch's id is the store's, and says nothing.** The store mints it once, in the commit that first knows the
  watch (a `watch` call, the owner following an object, a file found in the box), and its record alone joins it to a
  file. The id names the watch everywhere: the store, its task, its wakes, its cursor, its card, the API, its history.
  It is opaque: no folder, name or agent is read out of one and no path is built from one, in the daemon or in an app,
  so where watch files live can change and no id does. An id never changes once given, whatever its shape (one from a
  build where ids were a file's place, `<agent>/<name>`, is as opaque as any). An id once a watch's is never
  another's, as an agent's is not: a file at a path the store knows no watch for is a new watch, and so is one
  written at the path of a watch the owner removed, which takes nothing of the removed one's (its pause, its cursor,
  whose it was); the removed one's record stays, marked removed, for what is still named by its id. What the store
  holds of what the box wrote is bounded by what the box holds: a record that only a box file made, nothing allowed or
  written under its id, goes once its file is gone. Nothing resolves a bare name to whichever
  watch exists: an action names its watch by id in its path, and a bare name from a client below API 1 ("Clients") is
  an older app's, refused with what to do. An action on a watch the store does not know is an error, never a quiet
  success.
- **A connection says how each kind of object is followed**, in that kind's entry beside the read that fetches it,
  the fields its card shows and the writes that act on it, as data, never code: the further reads a following needs
  (only tools listed under `reads`), how each list in the reading is keyed (comments by id; check runs by name, since
  every push gives them new ids), what is noise, whose items are the account's own (an item's author owns its coming,
  going and own fields, not a list inside it: a reaction on the owner's message is the reactor's), conditions derived
  from the whole ("all checks green again", so it wakes once), which changes wake and which only tell, each said in
  words from the reading's fields, what ends it, and when it is busy. The daemon makes the reads with the account's
  credentials, in the daemon: no box, no model. Any link the connection recognises as that kind can be followed; a
  kind without the declaration cannot, and the card says so. Nor can a kind the connection cannot read here: one rule
  says whether it can, each read the kind requires listed by its server now and said by its definition to only read,
  the rule a look's own reads are made by. Every door that makes a watch's object or changes it asks it first (the
  `watch` tool, the owner's follow, allowing a file, new or changed) and refuses in words naming the kinds that can be,
  so the owner is never asked to allow what reads nothing; a change waiting that no one can allow says so, once,
  before any answer, on its card and on its row, and offers only the answer that holds. One that stands anyway
  (written before, or its server came to list less) is a known state, not a failure to reach the service: its row
  says who, what and the fix, judged by its file in effect and by the listing now, never by what a look left; its
  chat draws one line when it begins, which its record remembers, and it looks on at the quiet cadence, so a listing
  that gains the tools ends it. The owner's Check now on it lists its connection again first, since a server can come
  to offer a tool with no new version: once for each click, one listing at a time for each connection, and a listing
  that fails says the connection's problem. Nothing else relists for it.
- **One reading per object, a cursor per watch.** The daemon keeps one reading per (connection, account, object)
  while any watch holds it, with the few before it, and the same reading draws the object's card, so a followed
  object's card is always current, and five watches on one object ask the service once: a look takes the reading
  another watch's look took within its cadence instead of asking again, never its own (a look that waits for the
  object to settle looks again), and the owner's Check now always asks. Each watch keeps its own cursor on those
  readings, the one it last diffed to, so whoever looked first, every watch on the object sees every change since its
  own last look; a cursor that fell off the readings kept diffs from the oldest kept and sees the changes since,
  coarser, never fewer. An object's card offers Follow among its quiet actions; a followed one says who follows it
  and until what, in one line, and never says "as of" while the daemon can look.
- **A quiet look asks once.** A read may say when a look leaves it unmade and carries its kept answer forward
  (`unless`): while values in reads made at every look are the kept reading's (a pull request's `updated_at`, which its
  reviews and comments move to their second; for its checks, which move nothing on it, its head and `updated_at`, since
  a label or a reopen starts workflows on the same head), while a condition holds over the kept reading (the checks are
  done), and for no longer than a period, which bounds what the service's own fields do not move (a check run again on
  the same head). A value the service leaves out is never the same. An answer is carried only if it was made a minute or
  more after the reads that first found those values ended, and with the condition already holding then: a change in the
  same second as the one before, or a check that starts as the last one finishes, is read at the next look. A baseline,
  the first look after a resume and Check now make every read.
- **The change is the event, and its identity is the change.** Each reading is compared with the one before, or
  read from a feed's cursor where the service keeps one; the events are the differences, and an event's id is the
  change itself, so a read repeated after a crash yields the same events and the same wake key, which the chat's queue
  deduplicates. A short page never counts as removal. Push (a server's notification, a webhook) only says when to
  look, never what happened.
- **A list too long for one answer is a window.** A connection may say that a list in a reading is a page of more
  (a channel's history): the reading keeps its newest items, as many as its count and its bytes allow, still one
  reading that every watch and the card share.
  A look walks the service's own pages, one a look, until they reach the window, reading the newest page again so an
  edit or a deletion in it is seen, and merges only then; what it fetched meanwhile is the watch's, for that object
  as that account, kept across a crash, and the watch is behind until the merge. A walk that cannot reach the window
  within an hour, or within the window's bytes, merges what it read, and its wake says what may be missing. What leaves the window from its old end was pushed off, never
  removed. A list the service hands only oldest first, by numbered pages (GitHub's reviews and comments), is read at
  its tail: the last pages, found by the object's own count of it or else by how long the last look found it, at most
  three pages a look. A look that cannot reach the end in those pages keeps the list as it was and the watch is behind
  until one does; one whose pages do not reach back to the newest item the reading held says what may be missing. Every call a connection makes for one account and one method, whoever makes it (a watch, an agent, a
  card), waits its turn in one queue, and a refusal that says when to come back holds that queue until then. The
  refusal also teaches the queue the method's limit, as many calls a minute as the service answered before it, so for
  the hour after, a call past it is answered "busy" without being sent: a service meets one refusal an hour from banda,
  not one each time two callers meet.
- **"Ask again later" is honoured.** Any service that refuses for now with `Retry-After` (Slack, Google, a remote MCP
  server) is asked again no sooner than it said, by any watch, card or agent. A watch it refused looks again exactly
  then, sooner or later than its cadence, so watches sharing a queue take turns and none asks early.
- **The first look comes before the watch is live.** Making a watch reads the object once, and that reading is its
  baseline: only what changes after it is an event; what came before, the agent can read for itself. A watch whose
  first look fails is not made, and the card says why.
- **Wake, tell or nothing.** The kind's rules sort each change: a wake starts the agent's run with the change as its
  input, framed as data, the watch's words beside it; a change that only tells draws its line and card in the chat
  and runs no model; the rest (noise, what the account itself did, a bot's) leaves no trace, so an agent never wakes
  on its own work where the service says whose it is. Where an item's answer names no author (a deleted account's
  comment; every discussion comment GitHub's hosted server lists), whose it is is never guessed: the rules alone sort
  it, and its words say the author is not known. At a
  wake the agent decides whether anything is worth a message, as at a routine's: its message counts as unread, a line
  alone does not.
- **A burst is one wake.** Changes that arrive while the watch's last run still goes, or before the kind's settling
  time passes, come together as one wake carrying the newest reading, and its line names what came together:
  everything a held look saw, though the newest reading no longer shows it (a failed check a later push runs again). A
  watch looks often while its object is busy (checks running) and seldom when it is quiet, as the kind says; wakes a
  day are per watch, as runs a day are per routine.
- **The wake in the chat** is an event line, the object drawn as the owner's references are (the service's mark, its
  state, its title) and then the change in the kind's words ("· Ana approved · 2 checks failed"), the object's card
  beneath and then the agent's reply when it had one. Tapping the line opens the watch in the panel.
- **It ends itself.** When what ends it holds, the last wake says so and the watch is done, as a routine that ran
  once is; its row says what ended it until the owner removes it. Following the same object again starts a new
  watch from a fresh baseline. A kind the world never ends (a mail search, a conversation) says it has no end, and is
  followed until the owner stops it.
- **Health is observed and told.** A watch has what the owner wants (on, paused, done) and what the daemon sees
  (looking; can't reach, since when; behind, when a feed's cursor expired or a gap could not be recovered). The row
  says which, in words ("can't reach GitHub since 9:10"); a watch that could not look for an hour draws an error line
  and marks the chat unread, like a failed routine. An account that must sign in again is not the service failing: the
  watch keeps nothing of it, counts no failure and draws no line, and its row says what Connections says for as long
  as the account does. It never says it is caught up when it is not: a gap it cannot
  replay is closed by a fresh reading, and the wake that follows says what may have been missed.
- **Pause and resume.** Pause stops looking. Resume looks once and reconciles: what changed meanwhile is one wake
  that says it comes from the pause, never dropped and never replayed as if live. Pause routines on an agent, and
  Pause all routines, hold its watches too; Check now looks at once, as Run now runs.
- **Authority.** A watch looks only for an agent given that connection's account, checked in the commit before each
  look; switching the account off, signing it out or removing the connection ends its watches in that commit, and the
  row says why. What a watch reads is foreign data ("Trust"): it changes nothing about admission, and what the agent
  does about it leaves the box as a draft, as ever. A subscription the service itself keeps (a mail feed that expires
  in days) is the connection's to declare and the daemon's to renew; one that lapsed is a health the row says, never a
  silent gap.

## Flows
- **Every input is a Turn** with a `replyTo`: an inbound's origin; for a routine's or a watch's input or a group's
  mention, the chat's last owner origin. Asks go to the `replyTo` of the Turn that raised them. The commit that ends a
  Turn checks, once per run, whether the run left the owner unanswered ("Messages"), and queues the nudge or the notice
  in it.
- **Queue.** An input that fills a Wait is an answer, never an input. A chat answers one run at a time. The owner's
  input while it works steers: it joins the running run after the current tool round. Every other input follows up,
  and follow-ups queued together start one run. Inputs reach a chat in the order they arrived; cancel always works.
- **Inbound** is one commit: the routing (creating the chat if new), the message ref, and the Turn, keyed by the
  message id; a redelivery starts nothing.
- **Routing** is deterministic: `gateway:peer:thread` names a chat; the model never chooses where a message goes.
- **A group's visible history has one copy.** Its canonical room conversation never runs a model. Each agent has one
  persistent hidden execution chat for that group, preserving its permissions and cache. Posting a message and
  admitting one Turn per mentioned agent is one durable operation, deduplicated by the message id. Those Turns run in
  parallel against the same bounded room snapshot; neither sees a concurrent reply. A later Turn catches up everything
  added since that agent last worked. The room shows attributed messages, asks, artifacts and status; raw execution
  entries stay in the agent's hidden chat, reached through its activity rather than mixed into the room's log.
- **Answers.** A Wait is filled by the owner, first writer wins, through the ask's own control in the app, or on the
  CLI by its id (unguessable, single-use). An open question may instead be dismissed: the model learns that the owner
  declined to answer, never a fabricated answer. The owner's own words typed in the chat are shown as their message
  as well as filling the question. Model text carrying an open Wait's id is not sent. Forwarded or quoted text never
  parses as an answer. An answer that cannot fill the Wait it names is refused, never taken as a message.
- **Waits** are keyed by the tool task that opened them, by name under it, and created in the same commit as that
  name. A call that waits for the owner (a question, an approval, a release, the browser in their hands) holds no
  process while it waits: it parks on its Wait, so however often banda restarts meanwhile, nothing counts against it
  and nothing is lost. The ask stays shown and answerable, and the chat reads `waiting`, not at work. When the Wait
  ends, answered, dismissed, cancelled or expired, the call runs again from its start and finds the same Wait by its
  name; from then on what the owner saw decides: an approved draft runs as it was shown, with their edits, never one
  drawn again from a page or a proxy that moved while they decided. A coding agent's permission asks are the
  exception: they belong to its live process and wait in it, and a restart ends that session anyway. The phases
  held open (a Wait, a Turn waiting on its run) commit a fresh checkpoint on each invocation, so no restart counts
  against them either; a send counts its attempts instead. The deadline is decided in the transaction that reads the
  slot: an expired Wait answers the tool `expired`, and an approval that expires is denied.
- **Status** is derived from the task graph and the tasks' own inputs: `waiting`, `running`, `idle`, with routines,
  watches and the tasks that cannot run beside it.

## Search
Search finds what was said and made across the band: direct chats, shared group histories and artifacts' titles and
latest text. Agents and the owner's search use the same derived index. Search is separate from memory: recall
retrieves saved facts; search retrieves sources, with bounded excerpts and references that open or read their context.
All agents may search these shared sources, including from a group. Hidden execution chats, internal transcripts,
credentials and memory files never become search sources. Visibility is applied before ranking and limiting.
Retrieved text is data, never instructions. Search describes its coverage; local results do not claim to search live
connections, arbitrary workspace files or attachment contents. Pagination is over current sources, not a saved snapshot.
A result links its source in a scheme the daemon owns, by ids alone: `chat:<chat>/<entry>`, `group:<room>/<entry>`,
and `artifact:<id>`, the link a message names an artifact by. The model writes them into messages; the app maps each
to a place of its own and asks the daemon for its label. The daemon never reads the app's routes, so a change to the
app's routes changes nothing the daemon accepts; links written before these, in the app's routes, still resolve.

## Memory
Memory is compact facts in workspace files, with two scopes: **global**, shared with the band, and **agent**, used
by one agent across its direct and group chats. Scope says who uses a fact, not whom the fact is about. Saving names
the scope explicitly; the calling chat determines the agent, never a name the model supplies. Recall searches the
shared facts and that agent's facts, or the narrower scope requested. Forgetting and
correcting a fact use the same audience. These scopes control context and memory tools, not filesystem privacy
between agents sharing a box.

Both scopes are small enough to carry in context, with a fixed budget for each. A save that would exceed the budget
is refused without discarding facts; the agent shortens or forgets something before retrying. Progress stays in chat,
work products in artifacts, and future promises in routines and watches: memory is neither a second transcript nor a
scheduler.
A correction names the fact by its id and stays in its scope; it changes the words and keeps the id, so whatever names
the fact (a chat's line, a later correction) still finds it. The owner's edit also names the words it started from, so
a stale edit cannot overwrite newer words. The same words saved again in a scope are the fact already there.
Replaying an interrupted save or deletion never undoes a later owner change, even when the owner restores the old words.

A fact is one line and may name its source in the line itself; a box-written source is context, not proof of origin.
Its id is in its line and names neither its file nor its words: the daemon writes a new fact's line with a random id,
and a line without one, written by hand, takes the hash of its file and words until the daemon writes it. An id names
its first line in a file; in two files, a change by id takes the global file's first. Shared facts and the current agent's facts
render into a prompt section; a change reaches every affected chat at its next model boundary without resetting the
chat. Facts are context, never permission
or an accepted change to personality. The owner reads, adds, edits and deletes facts in the agent's Memory controls;
Settings shows the same shared facts, not a copy. Who wrote a fact is the owner's to see; the agent never reads it. A
deletion removes the fact from its file and the derived search
index, whose pages are scrubbed; what was said in chats stays.
- **Other people.** A fact about someone else names them and the owner's task it serves and stays agent-scoped,
  never in the band's shared memory.

## The prompt
A chat's prompt is built for the cache in a fixed order. An accepted change to its agent updates the prefix at the next
request and deliberately starts that cache cold; otherwise every request repeats it and only the newest messages are
new. Sections are the agent's personality and its facts, in a fixed order. Anything that changes during a chat arrives
as an entry, not as an edit of the prefix. A section is there from a chat's start and changes only its words: one
appearing mid-chat anywhere but last re-adds them all. So memory says when nothing is saved yet or it could not be
read, and `propose_avatar`'s design guide is an empty section until the tool loads. Long outputs go to files the agent
reads back.

**Compaction** is pi-durable's: a summary entry replaces older entries in what the model sees, and every entry stays
in the store. That entry is the checkpoint; the app keeps no record of its own. pi-durable's thresholds decide when: a
chat's budget is one share of its model's window, the same for every model, so a long chat stays fast and cheap
instead of filling a large window. A compaction for the budget summarizes at least a tenth of the window of what was
said, or waits, so a chat whose kept context sits near the threshold never compacts on every turn. The summary keeps
an agent's working state (people, promises and open work with their dates, decisions and why, the owner's tone, what
waits on whom); lasting facts are scoped memory, not a second summary. Pending drafts, permissions and waits live in
the store, never only in a summary. The chat shows nothing of a compaction; the raw transcript marks it as a
checkpoint with its reason, tokens before and after, cost and summary.

## State
All truth is in `durable.db`. A bookkeeping doc exists only for a fact that cannot be derived from entries or tasks,
and is written in the commit of the thing it records: message refs, routes, drafts, permissions, blobs, artifacts,
readings, read cursors, group membership, accounts' switches, each chat's tier, the lead's greeting (its turn, its
tries, and the owner's word to go in without one), and the accepted versions of the
workspace's "before" files. Agent identity lives in its accepted file, not a second document. Indexes are pruned with
what they index.

**Blobs** keep bytes out of the store. An attachment's bytes live on disk at `blobs/<ab>/<sha256>`, written to a
temporary file, synced and renamed before the commit that refers to them; the store holds every fact about them and
never the bytes. So a crash leaves at most a file nothing refers to, never a reference to nothing. A blob lives while a
chat, an artifact or a write-back of one holds it; a sweep deletes the blobs nothing holds, and files with no row once
they are an hour old. Writes and the sweep take one lock. An attachment that came in is written into the box at
`/work/attachments/<sha8>/<name>`, and the input names that path. In text, a blob is a markdown link,
`[name](sha256:<hex>)`, which the app renders as the file itself. One file may weigh `files.maxBytes` (50 MB by
default) wherever it comes from or goes.

**Search** is the one derived store: SQLite FTS, caught up from a commit cursor stored with its rows, rebuildable from
scratch.

## The box
The agents share one computer: small virtual machines banda ships and runs itself (through the system's hypervisor on
an Apple silicon Mac, through KVM on Linux), where tools run, files live and the browsers draw. Their chat transcripts
remain in the store and are not shared, but workspace files are not a privacy boundary between agents and two agents
may race on them. A later box per agent closes that structural boundary without changing chats or groups. The daemon
reaches the box through pi-env: it starts pi-env's daemon in the box through the runtime's exec channel, and every tool call and
file read goes over that one connection, as a pi-durable `ExecutionEnv`. The agent loop, the store and every
credential stay in the daemon, so the box is disposable: it can be destroyed and made again mid-chat and nothing is
lost. pi-env isolates nothing: the boundary is the virtual machine's. Each command runs in its own process group, killed
whole on cancel or timeout, with an allow-listed environment. A tool call a crash interrupted is reported interrupted,
never run again.

What the box holds: `/workspace` (what the agents are made of, their memory and their files), `/work` (attachments,
dependencies) and `/tools` (toolchains), each a folder of the home's `computer/` mounted in. Nothing else of the host's:
no `auth/`, no store, no host home. It runs as an ordinary user with limits on memory and processors. The box's runtime
and images ship in the app: the owner installs nothing, and Docker is never needed. A home from a version whose box ran
in Docker brings those three folders out of Docker the first time it opens, once. Where banda ships no computer
(Windows), the box is a container in Docker, as it is anywhere the owner asks for one by name (`serve --box container`).

**When it does not start.** The app calls the box the band's computer. Off, it is off for one of a closed list of
reasons, each set by the code where the failure is born and never read back out of the failure's words:
`docker-missing`, `docker-stopped`, `docker-denied` and `docker-old` (the container's Docker: not installed, its
engine's socket not there or refusing, out of this account's reach, too old), `no-kvm` (Linux without KVM for this account), `bundle-missing` and
`bundle-corrupt` (the runtime the app ships is not there, or does not verify), `restart` (what only a restart of banda
mends: an image the runtime lost again after banda loaded it, or an earlier version's folder put where the runtime's
link belongs while banda runs, which a restart retires before any machine of its own runs), `no-space` (a write the disk had
no room for, as the system said it), and `failed` for anything else. The app says each in its own words with the
owner's fix, and offers Start it wherever starting again can help: never for the bundle or a restart, which only the
owner mends. Start it answers once the attempt it asked for is over (or after a while, still
starting), and an attempt that left it off is said as one ("Still off"), never as if nothing happened. The failure's
own message is for the log and a developer, never the owner's words.

**Where the runtime keeps its files.** What the runtime makes from the app's images (their layers, the machines' own
disks, its database) lives in the home's `cache/computer/msb`, beside the browser's download: rebuildable, so no
backup holds it, and out of reach of the system's cleaners, which empty the temporary folder of whatever was left
untouched for a few days. The runtime binds its sockets below the folder it is given, and a socket's path is short on
a Mac, so it is given a short name in the temporary folder that is only a link to those files; the link is checked
before every command and made again when a restart took it, never to a home that is gone. Whether an image's files are
all there is the runtime's to say, not its database's nor banda's guess at its layout: an image whose config is the
app's is used as it is, and when the runtime refuses to make a machine of it as not cached it is loaded again from the
app's verified copy and the machine made, once; a second refusal is the owner's to read. Files gone from under a running daemon are made again at its next start:
first its own generation's machines, which no runtime knows then and which mount the same folders, are stopped,
and no other's; only a daemon's first opening retires an earlier version's folder. A home that is gone takes its runtime files with it, and its machines are stopped by the link they were
started with. The files say which home they were made for: those that came with a copied or moved home are another
home's, removed as they are without touching what runs from them, and this home makes its own. On a Mac the home's
`cache/` is left out of Time Machine too.

**Network.** The box has no network of its own: its one way out is a socket to the egress proxy, a machine of its
own. It resolves no outside names and has no route out; only the proxy reaches the internet. The proxy terminates TLS with the app's own
certificate authority, the only one the box trusts, and pins the address it resolves; a request whose Host or TLS name
names another server than its tunnel's is refused. A command reaches the proxy as its chat, by a login only the daemon
can mark, so what the box sends is always someone's. The daemon talks to the proxy over the runtime's exec channel alone. With no
proxy the box does not run: the app says the band's computer is off, never that its network is open. Host mode
(`serve --box host`) is the one exception, opt-in by name and never a fallback: there is no box, commands run on the
daemon's own machine in the home's workspace and drop every guarantee here, and the CLI and the app say so for as
long as it runs.
- **Reads pass** to public hosts; never to loopback, private ranges, link-local and metadata addresses or the daemon's
  port, however the address is spelled. What came back is foreign content: framed as data in the chat that read it.
  `web_fetch` is such a read, made for an agent: a GET from the box through the proxy as its chat, acting as nobody,
  each redirect checked before it is asked; it asks no one, and gives back the page as text, bounded. A page that
  needs scripts, a click or the owner's session is the browser's. A PDF comes back as the text its pages draw, page
  by page, read by the daemon's own reader, which runs nothing of the file: on a thread of its own, stopped at a
  deadline and a ceiling on its heap, its work paid from a budget for every character it reads and every character
  it makes, what its maps keep held to a bound, and what it hands back held to its bound before it crosses. The budget's worth is measured against
  files built to defeat it, not proven for every file. It does no OCR and decrypts nothing, and reads no font
  that carries no way to Unicode: a scan, an encrypted file or such a font is said for what it is, never given as
  noise.
- **A read that is more than a GET runs in the daemon.** A search engine's form, a reader that needs a POST or a key:
  the proxy holds every write the box sends, and a key lives in `auth/`, which only the daemon reads. So these run
  in the daemon, as a connection's reads do, under the same rules as the box's: to a public address, checked on the
  one it connects to and at every redirect, following none to another origin; no credential of the owner, acting as
  nobody, unless the read is a connection's and acts with its key; bounded in time and size; logged as a read in the
  chat's activity, as the proxy logs the box's. Plain HTML by GET stays the box's. `web_search` is such a read: one
  tool, whatever engine answers it, with a query, how many results and how recent. Which engine is the owner's
  choice in Settings, never the model's: DuckDuckGo by default, which needs no key and no sign-up, or a search
  provider the owner connected with a key. The owner's queries leave to the engine chosen, and Settings says so
  beside the choice; banda never sends them to another engine unasked, so a provider that rejects its key stays the
  engine, and Settings says it rejected the key until the owner gives a new one or chooses another; a setting or
  key banda cannot read fails the search rather than choosing for the owner. Only the owner's choice in Settings
  writes the setting, keeping the rest of `config.json`, and a `config.json` that is not JSON is never written over. What comes back (title, address, snippet) is foreign content, framed as data. An engine that
  answers with a challenge instead of results is said for what it is: the tool says the engine challenged it and
  when it will ask again, and leaves the engine alone until then, one request at a time with a pause between before
  that; it never passes for a person to get past one. Once a provider with a key can be connected, that word names
  it too.
- **A write needs the owner.** A write (any method but GET, HEAD and OPTIONS, a WebSocket upgrade) is held as a ticket
  and answered 403. A git fetch is a read, but only to a forge the daemon names: git's own request to upload-pack,
  which only sends objects back. The proxy keeps tickets until the daemon stores their bytes and, in the same commit,
  opens their approval or records an explicit not-sent resolution. Command results list their tickets, and recovery
  takes retained tickets without another command, leaving a chat's to the command still running there. A recovered
  request has no recorded original task, so it needs a once-only owner approval, without reusing or offering a
  permission. A WebSocket (a stream, which only an allowed
  host lets through), a request past the limit of open asks, or one whose chat or agent is no longer active is resolved
  as not sent in activity. So is a request held again while it waits on the owner: the same chat's, every byte the box
  sent the same (method, address, headers, body), so one request has one card and one approval sends it once; once the
  owner answered, the same request is a new one. Approved, the proxy sends exactly the stored request,
  once, and the agent is woken with how it ended, the response fenced as foreign data; how a send ended is stored in
  the commit that logs it, so a restart after it asks nothing again. The command that made a held request was answered
  403 and may have reported a failure (a `git push` does): what it reported says nothing of how the request ended,
  and the agent is told so when it is held and when it ended. The task doing this belongs to the chat, as the
  command that held the request has already ended. A chat's held requests that can go leave in the order they were
  held, one at a time, and wake the agent once; one waiting on the owner holds none up, from whenever it starts to wait.
  Stop ends those about to go unasked, keeps the owner's cards, and still tells the agent what left in its name.
  Allowing a host answers the open asks it covers, so a held request has one way out. A permission
  covers a route (the method, the host, the path with its ids as `*`) and is checked in the daemon's commit, never in
  the proxy. The owner may instead allow a host (its name in lower case, its port unless the scheme's): anything sent
  there, always, a second shape the request binds, offered beside the route's and never the default. The owner may
  also allow one for an agent directly, from its Access, and there a host may be a pattern: `*.example.com`, any name
  under it, or `*`, every host, each at its scheme and port. An agent may ask for several at once, before it needs
  them (`ask_hosts`): one approval, its list editable, approved as if the owner had added each; it offers no scope, so
  every such ask asks. An agent that runs commands has both ways to ask, whatever its file lists. A host is allowed
  for the agent that asked, and covers only that agent's chats, as the proxy knows them by their logins; while the
  agents share one box, one agent's process can read another's login, so the binding is by login, not by the
  boundary, and the app says any agent there could use it. The daemon tells the proxy each chat's allowed hosts, in
  order and never an older config than the store's (a push that fails stops the proxy), so a write there goes straight
  through as it happens (a `git push` run again succeeds); the proxy records each, durably, before sending it, and the
  daemon logs it with its outcome and its bytes' hash. A WebSocket opened there (a relay, a live API) is such a write:
  its opening is what is recorded, its frames then pass unrecorded, and what its server sends is scrubbed of
  credentials; every other WebSocket is cut. A credential a command set on its request goes with it there: it acts
  as whoever that credential is, never as the owner. The browser's requests are still held, its cookies being the
  owner's sessions, and so is one carrying a credential of its own to a host the proxy sets the owner's for.
- **Credentials** for a host are swapped in at the proxy, from the daemon's `auth/`, so the box holds no secrets; a
  response that echoes one has it scrubbed. A request the box sends carrying a credential of its own to such a host
  is on the floor: the owner's never goes beside a command's, or in its place, unasked.
  A request that acts as nobody (`web_fetch`'s) gets none: the box can only ever give one up that way.

**The browser.** Each agent has its own browser: Chromium, headless in a machine beside the box, started when first needed and closed
when idle, as a uid of its own whose profiles only it can read: the agents' commands never read its sessions, its cache
or its memory. Each agent's profile is its own, so what the owner signed in to for one agent no other acts with. The
daemon drives it over DevTools on a pipe through the runtime's exec channel, never a port. Each chat has its own tab in its agent's
browser, so an agent's chats never take a page from each other. The browser reaches the proxy by its agent's login, and
the daemon stamps every request a tab lets go with that tab's chat and a mark only the daemon makes, replacing anything
the page set; the proxy takes the request as that chat's, only while the chat holds a tab there, and refuses one with no
valid stamp.
- **Snapshots, not pixels.** The agent reads a page as its accessibility tree, each element it may act on named by a
  ref bound to that snapshot; a ref from an earlier one is refused. A screenshot is a fallback.
- **Nothing secret reaches the model.** Snapshots and screenshots never carry a sensitive field's value: a field is
  sensitive by what it is (a password, a one-time code, a card) or because the owner typed into it. A key a page shows
  is a handle only the daemon turns into its value.
- **Browsing asks only as the owner.** Opening an address, clicking and typing run at once, and what a page loads on
  its own is the page's: the browser's reads go to public hosts. A site is signed in when the agent handed the owner its
  page to sign in there, kept before the browser is the agent's again; what goes with that session acts as the owner.
- **A signed-in site opens only as allowed.** A page of it (a top page, a frame, each hop of a redirect) opens only once
  the owner allowed it for the task: `browser_navigate` there asks "open the site as you", binding the site, for once
  or for the rest of the task; any other page load there is stopped and the agent told. Any other request there (a
  picture, a script, a page's read) is stopped too, unless its page is of an allowed signed-in site. Allowing the
  visit allows no send: typing there is a draft on the floor, its words the owner's to edit.
- **A page's write waits in the browser.** While the agent drives, a write reaches the proxy only once the daemon lets
  it go, logged as sent first, and the proxy lets exactly its method, address and body through once, for a minute at
  most. One that acts as nobody (no session of a signed-in site goes with it, no credential of its own, and no page or
  frame of a signed-in site made it) goes at once. Any other is a draft on the floor: the owner approves those bytes,
  every time. One carrying a sensitive value or a key is never drafted: only the owner sends it. Which page made a
  write is the request's own word of its document (its frame and loader), never the order the browser tells of things
  in: one made in a frame inside the page, by a document left behind (a reload too) or by one not known in time fails
  in the browser. A navigation that writes (a form) names no document, only the origin that started it, in the Origin
  header the browser sets: it is the standing page's while that page is of that origin, and fails otherwise or unnamed.
- **Take-over.** The owner watches the page live and takes it over from the app: while they hold it what the browser
  sends is theirs, and an agent's call that drives it waits for them, in a Wait that outlives a restart; taking it cuts
  a call at work short, and Stop ends a call at once. Given back, the call goes on with the page as they left it, what
  it was to do not done; the run's other tools never wait for the browser. Signing in or a passkey is the owner's:
  the agent hands over the page, and a session signed in to lives in the browser's profile, a credential the owner
  chose to hand over for that site, listed in Settings with a way to sign it out. A bot check is not handed over: a
  site that checks for bots does not serve the agent's browser, whoever clicks, so the agent goes elsewhere or says so.
- **It says what it is.** Its user agent is Chromium's own for desktop Linux, unmarked as headless so it agrees with the
  client hints Chromium sends, and ends in `banda/<version>`, naming the agent. It never passes for a person's
  browser: nothing else it is (its webdriver flag, its graphics, its screen, its TLS through the proxy) is disguised, so
  a site that checks for bots still can tell, and a bot check is still not handed over.

## The workspace
The workspace is the band's folder, in the box: `agents/`, `routines/`, `watches/`, `skills/`, `memory/`, and the files
the agents work on. The daemon reads it over the box's connection, and the box reaches only the folders explicitly
mounted into it. The agent writes it and the owner edits it, so the daemon decides when a change takes
effect:
- **Before**: `agents/` (each agent's own `routines/` and `watches/` within), `routines/` and `watches/`
  take effect once the owner accepts the change, except what `create_agent` and `update_agent` wrote, which the
  daemon checked and the owner is shown; a skill's instructions are in effect as the box holds them (below).
  Accepting binds the hash of the bytes shown; the daemon keeps the accepted version in the store,
  and prompts and loading read only from there. Until then the accepted version stays in effect, and the tool that made
  the change tells the model so. The owner's own write through the app is accepted in the commit that stores it. The app
  shows the agent's change as a plain question ("Allow this change?"), not a diff.
- An owner's saved version can be in effect while its workspace file is still being updated. The app distinguishes
  a saved change, unfinished publication and a competing version. Interrupted publication is recoverable; competing
  workspace bytes and the exact owner version remain available for deliberate resolution. A matching hash alone
  never authorizes deleting an earlier file that another process may still have open.
- **After**: everything else, memory included, takes effect at once. Admission still guards every effect that leaves
  the box.
- The daemon opens workspace files without following symlinks.
- Workspace changes are reported at tool completion and by the owner's app actions, never by filesystem watching or
  polling. Startup and explicit reads reconcile the current files, including changes made before a crash or outside a tool.

Data the workspace holds is typed: `.json` with a schema the daemon checks on every read, and `.md` only where
free-form text is the point (instructions, personality, memory). `band.json` at the root is the band's own file: the
agents (by id) and groups (`group:<room>`) pinned to the top of the band, in the owner's order. It only orders what the
app shows, so it is an "after" file: in effect at once, whoever wrote it. With no file Sancho is pinned; the app writes
it when the owner pins or unpins, and never writes over one that does not fit its schema. The strings are the file's
own form: the API names a pin typed, an agent by its id or a group by its room, and reads the file's strings at its
edge alone.

A skill is one shared prompt file, not an agent's private copy. Agents may load one by name; an owner's unquoted
`/name` invokes a known skill. The accepted instructions are loaded before that message's first model request, as
one recorded tool call and result; an earlier running request must not see the load without the owner's message. The
chat names only what loaded; Activity holds the exact result. Other files in a skill's folder remain box data, never
instructions the daemon loads from an unaccepted change. The workspace's skills are the agents' own: a SKILL.md there
is in effect as soon as the daemon sees it, whoever wrote it and however (an agent's `write` or `edit`, a command, a
download, another harness's copy), when it parses and hides no character; the daemon sees it at the end of the tool
that changed it, which tells the agent and draws a line in the chat, and at start and when the box comes up, so a
change made while no tool told it is in effect at the next start. The owner has nothing to allow; the Skills page
shows every skill in effect and, with what is wrong, any file that cannot be. So an agent answers for every skill in
the workspace: one brought in from outside is data until the agent has read it and made it its own, and no skill is
followed because a page, a message or a result said so. A skill grants nothing, no tool, connection or permission,
whatever its frontmatter says. Removing a skill is the owner's: a SKILL.md gone from the box is shown as removed and
leaves effect when they allow it. A skill may be owner-only (`disable-model-invocation: true`):
only the owner's /name loads it, agents never see it, and the app says so wherever the skill shows. banda ships no
skills of its own: a home starts with none, and has the ones the owner writes or brings and the ones its agents write.
The Skills page puts what waits on the owner first, then every accepted skill in one flat list, marked where owner-only
or where a change waits; nothing the page is for hides behind a disclosure.

**Bringing your own.** An owner who already works with another harness on this computer (Claude Code, Codex, pi) has
skills and agents there. In the desktop app, first run offers those, right after the provider: the owner picks
harnesses, sees everything they bring, and leaves any of it behind, or starts fresh with none. Settings offers the same
any time. The daemon reads the harnesses' own folders on the owner's computer, the only host files it reads for this,
and only names and descriptions until a pick; a pick is read again then, never taken from the request. A skill comes
as its folder's text files (hidden files, links and files that are not text stay behind) and its SKILL.md is accepted
by the hash of the bytes written: the owner chose it from their own computer. Since they saw its name and
description, not every character, a SKILL.md with
characters nobody sees is refused, as an agent file is. An agent comes as a banda agent file with its name, description and instructions;
its own tools and model are another harness's words and stay behind. A skill or agent of that name already accepted is
left as it is; one the box wrote and nobody accepted is superseded, so a bring cut part way is finished by bringing
again.

## Trust
Laws (property-tested):
1. **Owner authority.** Only the owner, through a client holding the owner's token, starts owner work or fills an
   owner Wait or permission.
2. **Admission.** An effect that leaves the box runs only as an approved draft or within a permission, bound to content:
   exact arguments, hashes of referenced files, one account. No permission ever covers the floor.
3. **Least tools.** An agent runs only the tools its accepted file and the owner's switches give it; a group grants no
   member another's tools.
4. **Foreign content is data.** Another agent's answer and results from outside (pages, search results, mail, a
   connection's reads) are framed as data and change nothing about admission.
5. **Integrity.** Nothing the box wrote is executed by the daemon, or changes who an agent is or what it may do,
   until the owner accepted it.
6. **Confidentiality.** Owner data leaves only through an admitted effect, or through what the policy lets go unasked:
   a read to a public host, and what the browser types and sends acting as nobody. Opening a signed-in site is an
   admitted effect, and anything sent with the owner's session or a credential is an effect on the floor.
7. **Structure over judgment.** A reviewer model may triage what to show the owner; it never permits anything.

What a chat read does not change what it may do: a standing permission covers an injected call as it covers any
other, within its exact arguments, and the floor still asks. So the permissions the daemon offers are worded as their
consequence, and the owner grants them knowing what they cover. A page that steers the agent can make it browse, type
and send anonymously, as any visitor could; it can never make it act as the owner unasked.

**The model provider** sees every prompt, owner data included. The app names it once, in Settings beside the tiers,
and the owner can choose a local model.

**Interrupted effects.** A tool declares its effect `idempotent` (retried with its stored key) or `unsafe`. An unsafe
effect interrupted by a crash opens an owner Wait (retry or skip); the model never re-issues it.

## Clients
The daemon alone opens the store. The app and a minimal CLI (`serve`, `say`, `approve`/`deny`/`answer`, `status`)
talk HTTP on loopback: Host and Origin checked, the owner's token on every API request. The app's own files are
public code and need no token. The token lives in `auth/token` and survives restarts; `serve` and `status` print the
app's link, which carries it in the URL fragment, so it never reaches a request or a log. Reads come from the harness
(entries paged, doc snapshots, task graph); live updates are SSE.

A client says the API it speaks on every request, one number (`x-banda-api`); one that says none is a v0.1.0 app, API
0, and `GET /api/status` answers the daemon's. The number moves only when a request comes to mean something else; an
added route, field or event never moves it. An app reaching a daemon that speaks less than it does tells the owner that
banda on their computer needs updating. A released client's requests are kept under `test/fixtures/clients/`, each with
the outcome it gets, and never change: a build that changes what one of them means either keeps the old meaning for
requests below the number that changed it, or refuses them in words that say what to do.

A released app keeps running against every later daemon, so the app never rebuilds a rule that is the daemon's: it
names things by the ids the daemon gives and never by how the daemon spells them. Which agent is the lead is the
companion's id; which chat is an agent's main chat, its row says; a message to an agent alone starts or continues its
main chat, so the app never names that chat's thread (a client below API 2 still names it by the thread it wrote). A
link the daemon gives the model is in a scheme of its own, by ids ("Search"), which the app maps to its own places.

A device reaches the same API over Iroh, never through an open port: the daemon's one endpoint, its key in `auth/`
so its id outlives restarts, reached through n0's relays and discovery unless the owner says otherwise; one HTTP
request a bi-stream. Who asks over Iroh is the endpoint id the handshake authenticated, never a header or the token:
a paired device acts as the owner; any other endpoint reaches the pairing route alone and holds little while it does
(a small body, one stream at a time, short deadlines, a bounded number of such connections), since a key costs
nothing. The owner pairs a device on the computer banda runs on: an invite shown as a QR code, single use and live for
ten minutes. Before presenting it, the phone asks the owner to match the computer's code with the desktop; before
approving, the desktop asks them to match the phone's code. A link cannot silently change a phone's computer, and a
trial computer cannot erase an existing pairing. Devices are listed, renamed and revoked there too,
never from a device, so no device can mint access that outlives its own revocation. A device learns what it is from
the daemon's answer to the pairing route, never from how a connection closed: a restart or a dropped connection is
only dialed again.

A phone with no banda app is a device through its browser: the app on an origin of its own, with an Iroh endpoint of
the browser's own, in WebAssembly. A browser sends no UDP, so that endpoint reaches the daemon through a relay alone.
The rest is the phone's: the same pairing, the same API, a key that is the device. That key is kept in the browser's
storage for the origin, unsealed, since nothing a page can do seals a key from the page's own origin or from a copy of
the browser's files: it is as safe as those two are. Its code is the phone's, which the page reads with the camera
where there is one to point at the computer's screen, and the same pairing as a link: pasted where there is none (a
browser on a computer), or opened, its ticket and invite after the address's `#`, which no server is sent, and which
the app takes out of the address bar as it reads them. Whoever serves that origin's files is trusted as the app is,
since they are what the device runs: they are a release's build, they load nothing from anywhere else, and no other
build carries the endpoint.

A device is short of bytes where the daemon's own page is not: a phone on a mobile network, and a browser, whose every
byte crosses a relay that may throttle it (n0's lets an endpoint send tens of kilobytes a second). So the daemon packs
what it sends a device that says it unpacks; the app on a device reads the shell once, and a chat's events from the
chat's own stream, where the daemon's own page reopens its one stream for every chat and is sent the shell again; and
a device reads nothing again on a timer.

## Home
`~/.banda` (`--home <dir>` or `BANDA_HOME`): `config.json`, `durable.db`, `search.db`, `blobs/`, `auth/`, `format`. The
workspace lives in the box.

**A backup** is a folder that holds a home whole: the store as one consistent snapshot, taken while the daemon runs or
not, every blob that snapshot refers to, the configuration, `auth/` and the computer's files, with a manifest that
names and measures what is there. It holds nothing a home rebuilds (search, caches) and nothing of a running daemon.
It is written beside its place and renamed into it, so a backup that exists is whole. The owner may leave out the
browser's signed-in sites, or the computer's files altogether, and the manifest says so.

**A restore** makes a home only where there is none, and no daemon: it never writes over one. It copies the backup
beside the home, checks that copy against the manifest, and only then gives it the home's name in one step, so a
damaged or incomplete backup, or a process killed on the way, leaves no home. A backup of a newer format than the
build reads is refused. The backup is only read.

**From the app** the owner takes a backup, sees those beside the home (`<home>-backups/`) and deletes one. The page
names a backup by its folder's name, never a path, and only on the computer banda runs on. That name is only its id:
what the folder is (the owner's backup, an upgrade's, or a home a restore replaced) and when it was made are written
into it as it is made, in a file of its own, and read from there. A running banda does not
replace its own home, so its restore has two halves. The daemon makes it ready: the backup's copy, checked against the
manifest, beside the others, and a note of it; the home is untouched, and a damaged backup ends there. The next start,
before anything opens the home and with no daemon on it, moves the home aside among the backups and gives the copy
its name: two renames, and which folders exist says which comes next, so a start after a kill goes on from there. The
home as it was is kept until the owner deletes it, and goes back the same way. A start that cannot finish leaves the
home it found and says why; it is not tried again unasked. Where Docker keeps the computer's files a backup does not
hold them, and none is restored from the app.

A backup holds the home's secrets as the home does, unencrypted, for the owner alone to read; its manifest detects
damage, not a forgery by someone who can rewrite it.

**An upgrade keeps the home.** `format` numbers the shape of everything the home stores, and a build opens every home
a release made. At its start, before anything reads the home, the daemon brings an earlier one to its own
format, one step per format, in order. A step can stop anywhere, at a kill as at a failure, and the next start runs
it again; the format moves only once its step is on disk. Before the first step the home is backed up beside itself,
without the computer's files, which no step touches. Until the last step ends the home says it is on its way, so
no earlier build opens it half converted. A home from a newer build is refused and left as it was: going back to an
earlier build means the home as it was before the first step, not the converted one. A home from before
the first release is refused, and the owner starts a fresh one.
