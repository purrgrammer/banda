import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { defaultAvatarFace } from "../src/core/avatar-face.ts";
import { type WebServer, webServer } from "./helpers.ts";
import { COMMAND_MS, hasChrome, openChrome } from "./smoke/chrome.ts";
import { chooseMessageAction } from "./smoke/message-actions.ts";

const fixture = fileURLToPath(new URL("../web/message-layout-fixture.tsx", import.meta.url));
const at = Date.UTC(2026, 10, 4, 10, 42);
const words = [
	"Hi",
	"A longer owner message that wraps across several lines without colliding with its copy control or timestamp. ".repeat(
		4,
	),
];
const agents = [{ id: "mara", name: "Mara", face: defaultAvatarFace() }];
const longName = "Ana María de la Vega Ortega Fernández Hidalgo";
// every text size the app sets words in, from a line's small print to a display heading
const sizes = ["text-meta", "text-ui", "text-body", "text-heading", "text-display"];
// the band as the shell says it, for a real 1:1 chat with Cervantes: nothing but AgentChat tells it who can be named
const shellAgents = [
	...agents,
	{ id: "ana", name: "Ana María", face: defaultAvatarFace() },
	{ id: "long", name: longName, face: defaultAvatarFace() },
	{ id: "cervantes", name: "Cervantes", face: defaultAvatarFace() },
].map((agent) => ({ name: agent.id, accepted: { sha: agent.id, text: "", agent: { ...agent, state: "active" } } }));
const directChat = 30;
const directText = `Ask @Mara, then @mara, and @Ana María about @${longName}, @Cervantes too, but not @Nobody.`;
const live = (event: object) => `data: ${JSON.stringify({ type: "live", chat: directChat, event })}\n\n`;
const groupMention = words.length + 2;
// an artifact that is an image, as the Library holds it: two versions, each its own blob, wider than a message shows
const coastShas = ["c".repeat(64), "d".repeat(64)];
const coast = {
	id: "c0a57c0a57c0a57c",
	title: "Coast photo",
	path: "/workspace/coast.svg",
	mimeType: "image/svg+xml",
	kind: "image",
	versions: coastShas.map((sha, i) => ({ n: i + 1, sha, size: 100, at, by: "companion" })),
	published: {},
	chat: 21,
	at,
};
const coastBytes =
	'<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="#9db0c6"/></svg>';
const group = {
	room: 20,
	name: "Layout group",
	members: ["mara"],
	working: [],
	at,
	latest: groupMention,
	read: groupMention,
	unread: 0,
	executions: { mara: 21 },
	asking: [],
	asks: [],
	notices: [],
	messages: [
		...words.map((text, i) => ({ entry: i + 1, text, author: { owner: true }, mentions: [], at })),
		// a member's message that published to the Library carries its card, then one it showed again by id
		{
			entry: words.length + 1,
			text: "Here is the landing.",
			author: { agent: "mara" },
			mentions: [],
			at,
			artifacts: [
				{ id: "a1b2c3d4e5f60718", n: 2, title: "banda landing", kind: "page" },
				{ id: "0f1e2d3c4b5a6978", n: 1, title: "Launch checklist", kind: "markdown" },
				// an image: drawn as the image itself, at the version the message shows
				{ id: coast.id, n: 1, title: coast.title, kind: "image" },
			],
		},
		{ entry: groupMention, text: "Ask @Mara about it.", author: { owner: true }, mentions: ["mara"], at },
	],
};
let server: WebServer;
let base: string;

beforeAll(async () => {
	if (!hasChrome()) return;
	server = await webServer({
		plugins: [
			{
				name: "message-layout-fixture",
				resolveId: (id) => (id === "/message-layout-fixture.tsx" ? fixture : undefined),
				load(id) {
					if (id !== fixture) return;
					return `import React from 'react'; import { createRoot } from 'react-dom/client';
				import { FeedView } from '/src/app/Feed.tsx'; import { GroupChat } from '/src/app/GroupChat.tsx';
				import { Markdown } from '/src/components/Markdown.tsx'; import '/src/styles/globals.css';
				import { Mentionable } from '/src/components/MentionChip.tsx';
				import { Bubble, Mention } from '/src/chat/Feed.tsx';
				import { AgentChat } from '/src/app/AgentChat.tsx'; import { showAgents } from '/src/lib/shell.ts';
				const who={name:'Mara',face:${JSON.stringify(defaultAvatarFace())}};
				showAgents(${JSON.stringify(shellAgents)});
				createRoot(document.getElementById('root')).render(<main style={{padding:16,maxWidth:1000,margin:'auto'}}>
				{${JSON.stringify(words)}.map((text,i)=><section id={'direct-'+i} key={i}><FeedView chat={10} who={who} compact={false} segments={[{kind:'owner',key:String(i+1),text,files:[],at:${at}}]} /></section>)}
				<div id="group" style={{height:1200,display:'flex'}}><GroupChat room={20} phone={innerWidth<768} agents={${JSON.stringify(agents)}} onBack={()=>{}} /></div>
				{[1,2,3].map(level=><section data-heading={level} key={level}><FeedView chat={10} who={who} compact={false} segments={[{kind:'companion',key:'h'+level,text:'#'.repeat(level)+' Leading heading\\n\\nParagraph\\n\\n'+'#'.repeat(level)+' Later heading',files:[],undelivered:false}]} /></section>)}
				<Mentionable.Provider value={${JSON.stringify(agents)}}>{[true,false].map(mine=><section data-mentions={mine?'owner':'agent'} key={String(mine)}><Bubble mine={mine}><Markdown>{'Ask [@Mara](#/a/mara) about [this page](https://example.com) and \`POST /coupon\`.'}</Markdown></Bubble></section>)}</Mentionable.Provider>
				<section data-mentions="sizes">{${JSON.stringify(sizes)}.map(size=><p key={size} className={size}>Ask <Mention who={${JSON.stringify(agents[0])}} /> today</p>)}</section>
				<div className="banda-document">{[1,2,3].map(level=><section data-document={level} key={level}><Markdown>{'#'.repeat(level)+' Document heading'}</Markdown></section>)}</div>
				<div id="direct-chat" style={{height:800,display:'flex',position:'relative'}}><AgentChat agent="cervantes" who={{id:'cervantes',name:'Cervantes',face:${JSON.stringify(defaultAvatarFace())}}} row={{chat:${directChat},read:1,state:'idle'}} phone={innerWidth<768} panelOpen={false} onBack={()=>{}} onPanel={()=>{}} /></div>
				</main>);`;
				},
				configureServer(vite) {
					vite.middlewares.use((req, res, next) => {
						const path = (req.url ?? "").split("?")[0];
						if (path === "/message-layout") {
							void vite
								.transformIndexHtml(
									req.url ?? "",
									'<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script type="module" src="/message-layout-fixture.tsx"></script>',
								)
								.then((html) => {
									res.setHeader("content-type", "text/html");
									res.end(html);
								});
							return;
						}
						if (path === "/api/events") {
							res.setHeader("content-type", "text/event-stream");
							res.write(": fixture\n\n");
							res.write(`data: ${JSON.stringify({ type: "artifacts", artifacts: [coast] })}\n\n`);
							if ((req.url ?? "").includes(`chat=${directChat}`)) {
								res.write(live({ type: "ready", tail: 1, busy: false, partial: [], running: [] }));
								res.write(live({ type: "queued", queued: [{ id: "q1", text: "Later, @Mara." }] }));
							}
							return;
						}
						// a message being sent stays on its way, for the test to see it there
						if (path === "/api/messages") return;
						if (path === `/api/blobs/${coastShas[0]}`) {
							res.setHeader("content-type", "image/svg+xml");
							res.end(coastBytes);
							return;
						}
						if (path?.startsWith("/api/")) {
							res.setHeader("content-type", "application/json");
							const items = { items: [{ id: 1, role: "user", text: directText, at }] };
							res.end(
								JSON.stringify(
									path === "/api/groups/20"
										? group
										: path === "/api/skills"
											? []
											: path === `/api/chats/${directChat}/items`
												? items
												: {},
								),
							);
							return;
						}
						next();
					});
				},
			},
		],
	});
	base = server.origin;
});
afterAll(async () => {
	await server?.close();
});

type LayoutPage = {
	run<T>(expression: string): Promise<T>;
	until(expression: string): Promise<void>;
	input(method: string, params: object): Promise<unknown>;
};
/** The same Chrome as smoke/chrome; adds real pointer and keyboard input for CSS hover/focus. */
async function withLayoutPage(width: number, use: (page: LayoutPage) => Promise<void>) {
	const chrome = await openChrome();
	try {
		const send = <T>(method: string, params: object = {}, sessionId?: string) =>
			chrome.cdp.send<T>(method, params, sessionId, COMMAND_MS);
		const { targetId } = await send<{ targetId: string }>("Target.createTarget", { url: "about:blank" });
		const { sessionId } = await send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
		const input = (method: string, params: object) => send(method, params, sessionId);
		await input("Emulation.setDeviceMetricsOverride", {
			width,
			height: 1000,
			deviceScaleFactor: 1,
			mobile: width < 768,
		});
		await input("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
		const run = async <T>(expression: string): Promise<T> => {
			const data = await send<{ result: { value: T }; exceptionDetails?: { text: string } }>(
				"Runtime.evaluate",
				{ expression, awaitPromise: true, returnByValue: true },
				sessionId,
			);
			if (data.exceptionDetails) throw new Error(data.exceptionDetails.text);
			return data.result.value;
		};
		const page: LayoutPage = {
			run,
			input,
			until: async (expression) => {
				const end = Date.now() + 30000;
				while (!(await run(`Boolean(${expression})`))) {
					if (Date.now() > end) throw new Error(`timed out: ${expression}`);
					await new Promise((resolve) => setTimeout(resolve, 50));
				}
			},
		};
		await input("Page.navigate", { url: `${base}/message-layout#token=layout-test` });
		await page.until(
			`document.querySelector('[data-heading="3"] h3') && document.querySelector('#group [data-entry="2"] button[aria-label="Message actions"]')`,
		);
		await run("document.fonts.ready.then(()=>true)");
		await use(page);
	} finally {
		await chrome.stop();
	}
}

for (const width of [390, 1440])
	it.skipIf(!hasChrome())(
		`a member's artifacts show as cards in the group, each opening at its version at ${width}px`,
		async () => {
			await withLayoutPage(width, async (page) => {
				const entry = `#group [data-entry="${words.length + 1}"]`;
				await page.until(`document.querySelector(${JSON.stringify(entry)})?.textContent.includes('banda landing')`);
				expect(await page.run<string>(`document.querySelector(${JSON.stringify(entry)}).textContent`)).toContain(
					"Version 2",
				);
				await page.run(
					`[...document.querySelectorAll(${JSON.stringify(`${entry} button`)})].find(b=>b.textContent.trim()==='Open').click()`,
				);
				expect(await page.run<string>("location.hash")).toBe("#/artifact/a1b2c3d4e5f60718?v=2");
				// the one shown again: its own card, after the published one, fitting the width
				const cards = await page.run<string[]>(
					`[...document.querySelectorAll(${JSON.stringify(`${entry} button`)})].filter(b=>b.textContent.trim()==='Open').map(b=>b.closest('div').textContent)`,
				);
				expect(cards).toHaveLength(2);
				expect(cards[1]).toContain("Launch checklist");
				expect(await page.run<boolean>("document.documentElement.scrollWidth <= innerWidth")).toBe(true);
				await page.run(
					`[...document.querySelectorAll(${JSON.stringify(`${entry} button`)})].filter(b=>b.textContent.trim()==='Open')[1].click()`,
				);
				expect(await page.run<string>("location.hash")).toBe("#/artifact/0f1e2d3c4b5a6978?v=1");
			});
		},
		60_000,
	);

for (const width of [390, 1440])
	it.skipIf(!hasChrome())(
		`an artifact that is an image shows as the image, captioned, and a tap opens the artifact at ${width}px`,
		async () => {
			await withLayoutPage(width, async (page) => {
				const shown = `#group [data-entry="${words.length + 1}"] [data-artifact-image]`;
				const q = JSON.stringify(shown);
				// the bytes of the version the message shows (the first), never the newest's: only that blob is served
				await page.until(`document.querySelector(${JSON.stringify(`${shown} img`)})?.naturalWidth > 0`);
				const image = await page.run<{ width: number; right: number; alt: string }>(
					`(()=>{const i=document.querySelector(${JSON.stringify(`${shown} img`)});const r=i.getBoundingClientRect();return {width:r.width,right:r.right,alt:i.alt}})()`,
				);
				// as an attached image: 280px at most, inside the page
				expect(image.width).toBeGreaterThan(200);
				expect(image.width).toBeLessThanOrEqual(280);
				expect(image.right).toBeLessThanOrEqual(width);
				expect(image.alt).toBe("Coast photo");
				expect(await page.run<boolean>("document.documentElement.scrollWidth <= innerWidth")).toBe(true);
				// its caption: the title and, with more than one version, how many; no card, no Open
				expect(await page.run<string>(`document.querySelector(${q}).querySelector('figcaption').textContent`)).toBe(
					"Coast photo· 2 versions",
				);
				expect(await page.run<boolean>(`document.querySelector(${q}).closest('[data-tile]') === null`)).toBe(true);
				// a tap opens the artifact at the message's version, not the zoom
				await page.run(`document.querySelector(${JSON.stringify(`${shown} button`)}).click()`);
				expect(await page.run<string>("location.hash")).toBe(`#/artifact/${coast.id}?v=1`);
				expect(await page.run<boolean>("document.querySelector('dialog[open]') === null")).toBe(true);
				expect(
					await page.run<number>(`document.querySelectorAll(${JSON.stringify(`${shown} [data-rmiz]`)}).length`),
				).toBe(0);
			});
		},
		60_000,
	);

for (const width of [320, 390, 1440]) {
	it.skipIf(!hasChrome())(
		`every agent the owner names shows as a whole chip with its face, in a chat and a group, at ${width}px`,
		async () => {
			await withLayoutPage(width, async (page) => {
				const bubble = (words: string) =>
					`[...document.querySelectorAll('#direct-chat [data-message-bubble]')].find(b=>b.textContent.includes(${JSON.stringify(words)}))`;
				const chips = (root: string) => `[...${root}.querySelectorAll('a[href^="#/a/"]')]`;
				// each chip as it stands: its name's text, the agent its face names, the lines its words take, inside its bubble
				const read = (root: string) =>
					page.run<
						{ name: string; face: string; faceWidth: number; lines: number; inside: boolean }[]
					>(`${chips(root)}.map(chip=>{
						const words=chip.lastChild;
						const range=document.createRange();range.selectNodeContents(words);
						const face=chip.querySelector('[role="img"]');
						const box=chip.getBoundingClientRect(),holder=chip.closest('[data-message-bubble]').getBoundingClientRect();
						return {name:words.textContent,face:face.getAttribute('aria-label'),faceWidth:face.getBoundingClientRect().width,lines:new Set([...range.getClientRects()].map(r=>Math.round(r.top))).size,inside:box.right<=holder.right+0.5&&box.left>=holder.left-0.5};
					})`);
				const whole = (seen: Awaited<ReturnType<typeof read>>) => {
					for (const chip of seen) {
						expect(chip.face, JSON.stringify(chip)).toBe(chip.name);
						expect(chip.faceWidth, JSON.stringify(chip)).toBeGreaterThan(0);
						expect(chip.lines, JSON.stringify(chip)).toBe(1);
						expect(chip.inside, JSON.stringify(chip)).toBe(true);
					}
				};
				const taken = bubble("but not");
				await page.until(`${taken} && ${chips(taken)}.length===5`);
				const direct = await read(taken);
				// whatever the case it was typed in, under the agent's own name; this chat's own agent too
				expect(direct.map((chip) => chip.name)).toEqual(["Mara", "Mara", "Ana María", longName, "Cervantes"]);
				whole(direct);
				const said = await page.run<string>(`${taken}.textContent`);
				expect(said).toContain("@Nobody");
				expect(said).not.toContain("](#/a/");
				// Copy gives what the owner wrote, not the link drawn for the eye
				await page.run(
					`Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async t=>{window.copied=t}}})`,
				);
				await chooseMessageAction(
					page,
					`${taken}.parentElement.querySelector('button[aria-label="Message actions"]')`,
					"Copy",
				);
				await page.until("window.copied");
				expect(await page.run<string>("window.copied")).toBe(directText);
				// on its way as much as taken: queued, and sending
				const queued = bubble("Later,");
				await page.until(`${queued} && ${chips(queued)}.length===1`);
				whole(await read(queued));
				await page.run(`document.querySelector('#direct-chat textarea').focus()`);
				await page.input("Input.insertText", { text: "Now @Mara" });
				await page.until(`!document.querySelector('#direct-chat button[aria-label="Send"]').disabled`);
				await page.run(`document.querySelector('#direct-chat button[aria-label="Send"]').click()`);
				const sending = bubble("Now");
				await page.until(`${sending} && ${chips(sending)}.length===1`);
				whole(await read(sending));
				const inGroup = `document.querySelector('#group [data-entry="${groupMention}"]')`;
				await page.until(`${inGroup} && ${chips(inGroup)}.length===1`);
				const named = await read(inGroup);
				expect(named.map((chip) => chip.name)).toEqual(["Mara"]);
				whole(named);
				expect(await page.run<boolean>("document.documentElement.scrollWidth <= innerWidth")).toBe(true);
			});
		},
		60_000,
	);
	it.skipIf(!hasChrome())(
		`a mention sits on its line: its name on the words' baseline, its face within their height, at ${width}px`,
		async () => {
			await withLayoutPage(width, async (page) => {
				const roots = {
					owner: `document.querySelector('[data-mentions="owner"]')`,
					agent: `document.querySelector('[data-mentions="agent"]')`,
					chat: `[...document.querySelectorAll('#direct-chat [data-message-bubble]')].find(b=>b.textContent.includes('but not'))`,
					group: `document.querySelector('#group [data-entry="${groupMention}"]')`,
					sizes: `document.querySelector('[data-mentions="sizes"]')`,
				};
				for (const [where, root] of Object.entries(roots)) {
					await page.until(`${root}?.querySelector('a[href^="#/a/"]')`);
					// each mention against the words of its own line: the text's box (its font's ascent to descent) on that
					// line, out of every text in the same paragraph but mentions and code
					const seen = await page.run<
						{ name: string; baseline: number; faceTop: number; faceBottom: number; height: number; line: number }[]
					>(`[...${root}.querySelectorAll('a[href^="#/a/"]')].map(a=>{
						const name=document.createRange();name.selectNodeContents(a.lastChild);
						const said=[...name.getClientRects()].at(-1),face=a.querySelector('[role="img"]').getBoundingClientRect();
						const block=a.closest('p')??a.parentElement;
						const texts=document.createTreeWalker(block,NodeFilter.SHOW_TEXT),rects=[];
						for(let node;(node=texts.nextNode());){
							if(!node.textContent.trim()||node.parentElement.closest('a[href^="#/a/"],code'))continue;
							const range=document.createRange();range.selectNodeContents(node);rects.push(...range.getClientRects());
						}
						const height=parseFloat(getComputedStyle(block).lineHeight);
						// a name alone on its line (one too long to share it) is measured against its own words
						const line=rects.filter(r=>Math.abs(r.top-said.top)<height/2).sort((x,y)=>Math.abs(x.top-said.top)-Math.abs(y.top-said.top))[0]??said;
						return {name:a.lastChild.textContent,baseline:line.bottom-said.bottom,faceTop:face.top-line.top,faceBottom:line.bottom-face.bottom,height:a.getBoundingClientRect().height,line:height};
					})`);
					expect(seen.length, where).toBe(where === "chat" ? 5 : where === "sizes" ? sizes.length : 1);
					for (const mention of seen) {
						const said = `${where}: ${JSON.stringify(mention)}`;
						// the same font on the same baseline ends at the same descent
						expect(Math.abs(mention.baseline), said).toBeLessThanOrEqual(0.5);
						expect(mention.faceTop, said).toBeGreaterThanOrEqual(-0.5);
						expect(mention.faceBottom, said).toBeGreaterThanOrEqual(-0.5);
						// centred on them, not riding high or low
						expect(Math.abs(mention.faceTop - mention.faceBottom), said).toBeLessThanOrEqual(1);
						// and it never pushes its line apart
						expect(mention.height, said).toBeLessThanOrEqual(mention.line + 0.5);
					}
				}
			});
		},
		60000,
	);
	it.skipIf(!hasChrome())(
		`mention chips and inline code keep readable ink in both themes at ${width}px`,
		async () => {
			await withLayoutPage(width, async (page) => {
				// every element the colours are read from, in each message with mentions: a message renders its inline code
				// and links after its mention, so waiting for the mention alone reads elements that are not there yet
				const missing = `(() => {
					const roots = [...document.querySelectorAll('[data-mentions="owner"], [data-mentions="agent"]')];
					const gone = ['owner', 'agent'].filter(kind => !roots.some(root => root.dataset.mentions === kind)).map(kind => 'a message with mentions from the ' + kind);
					for (const [i, root] of roots.entries())
						for (const [what, selector] of [['the mention of Mara', 'a[href="#/a/mara"]'], ['inline code', '[data-streamdown="inline-code"], :not(pre) > code'], ['the example.com link', 'a[href^="https://example.com"]'], ['the bubble', '[data-message-bubble]']])
							if (!root.querySelector(selector)) gone.push(what + ' in message ' + (i + 1) + ' (' + root.dataset.mentions + ')');
					return gone;
				})()`;
				try {
					await page.until(`${missing}.length === 0`);
				} catch {
					throw new Error(`not on the page: ${(await page.run<string[]>(missing)).join("; ")}`);
				}
				for (const theme of ["light", "dark"]) {
					await page.run(`document.documentElement.className=${JSON.stringify(theme)}`);
					const gone = await page.run<string[]>(missing);
					if (gone.length > 0) throw new Error(`not on the page in ${theme}: ${gone.join("; ")}`);
					const colors = await page.run<{ contrast: number; code: number; plainInherits: boolean }[]>(`(() => {
						const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
						const ctx = canvas.getContext('2d');
						const luminance = color => {
							ctx.fillStyle = color; ctx.fillRect(0,0,1,1);
							const rgb = [...ctx.getImageData(0,0,1,1).data].slice(0,3).map(v => {
								v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
							});
							return rgb[0]*.2126 + rgb[1]*.7152 + rgb[2]*.0722;
						};
						// what an element's words are drawn on: its own fill, else the nearest one under it
						const ground = element => {
							for (let at = element; at; at = at.parentElement) {
								const fill = getComputedStyle(at).backgroundColor;
								if (!/^rgba\\(.*, 0\\)$|^transparent$/.test(fill)) return fill;
							}
							return 'white';
						};
						const contrast = element => {
							const fg = luminance(getComputedStyle(element).color), bg = luminance(ground(element));
							return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05);
						};
						return [...document.querySelectorAll('[data-mentions="owner"], [data-mentions="agent"]')].map(root => {
							return {contrast:contrast(root.querySelector('a[href="#/a/mara"]')),
								code:contrast(root.querySelector('[data-streamdown="inline-code"], :not(pre) > code')),
								plainInherits:getComputedStyle(root.querySelector('a[href^="https://example.com"]')).color === getComputedStyle(root.querySelector('[data-message-bubble]')).color};
						});
					})()`);
					for (const color of colors) {
						expect(color.contrast, `${theme}: ${JSON.stringify(color)}`).toBeGreaterThanOrEqual(4.5);
						expect(color.code, `${theme}: ${JSON.stringify(color)}`).toBeGreaterThanOrEqual(4.5);
						expect(color.plainInherits).toBe(true);
					}
				}
			});
		},
		60000,
	);
	it.skipIf(!hasChrome())(
		`leading headings keep bubble spacing, not document spacing, at ${width}px`,
		async () => {
			await withLayoutPage(width, async (page) => {
				for (const level of [1, 2, 3]) {
					const spacing = await page.run<{ first: number; padding: number; later: number; document: number }>(
						`(()=>{const headings=document.querySelectorAll('[data-heading="${level}"] h${level}');return {first:parseFloat(getComputedStyle(headings[0]).marginTop),padding:parseFloat(getComputedStyle(headings[0]).paddingTop),later:parseFloat(getComputedStyle(headings[1]).marginTop),document:parseFloat(getComputedStyle(document.querySelector('[data-document="${level}"] h${level}')).marginTop)};})()`,
					);
					expect(spacing).toEqual({
						first: 0,
						padding: 0,
						later: 24,
						document: level === 1 ? 0 : level === 2 ? 32 : 24,
					});
				}
			});
		},
		60000,
	);
	it.skipIf(!hasChrome())(
		`copy and timestamp never overlap or jump at ${width}px`,
		async () => {
			await withLayoutPage(width, async (page) => {
				for (const selector of ["#direct-0", "#direct-1", '#group [data-entry="1"]', '#group [data-entry="2"]']) {
					await page.run(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'})`);
					const measure = `(()=>{const root=document.querySelector(${JSON.stringify(selector)});const copy=root.querySelector('button[aria-label="Message actions"]');const stamp=Array.from(root.querySelectorAll('span')).find(e=>e.textContent===new Date(${at}).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}));const a=copy.getBoundingClientRect(),b=stamp.getBoundingClientRect(),r=root.getBoundingClientRect();return {overlap:a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top,copyY:a.top-r.top,timeY:b.top-r.top,height:r.height,copyX:a.left,copyTop:a.top,opacity:getComputedStyle(copy).opacity};})()`;
					const before = await page.run<{
						overlap: boolean;
						copyY: number;
						timeY: number;
						height: number;
						copyX: number;
						copyTop: number;
						opacity: string;
					}>(measure);
					expect(before.overlap, `${selector}: ${JSON.stringify(before)}`).toBe(false);
					const stable = async () =>
						expect(await page.run<typeof before>(measure)).toMatchObject({
							overlap: false,
							copyY: before.copyY,
							timeY: before.timeY,
							height: before.height,
						});
					await page.input("Input.dispatchMouseEvent", {
						type: "mouseMoved",
						x: before.copyX + 10,
						y: before.copyTop + 10,
					});
					await page.until(
						`getComputedStyle(document.querySelector(${JSON.stringify(selector)}+' button[aria-label="Message actions"]')).opacity==='1'`,
					);
					await stable();
					await page.input("Input.dispatchMouseEvent", { type: "mouseMoved", x: 0, y: 0 });
					await page.run(
						`document.querySelector(${JSON.stringify(selector)}+' button[aria-label="Message actions"]').focus({preventScroll:true})`,
					);
					await page.input("Input.dispatchKeyEvent", {
						type: "keyDown",
						key: "Shift",
						code: "ShiftLeft",
						modifiers: 8,
					});
					await page.input("Input.dispatchKeyEvent", { type: "keyUp", key: "Shift", code: "ShiftLeft" });
					await page.until(
						`getComputedStyle(document.querySelector(${JSON.stringify(selector)}+' button[aria-label="Message actions"]')).opacity==='1'`,
					);
					await stable();
					await page.input("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter" });
					await page.input("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter" });
					await page.until(`document.querySelector('[role="menuitem"]')?.textContent.trim() === 'Copy'`);
					const after = await page.run<typeof before>(measure);
					expect(after).toMatchObject({
						overlap: false,
						copyY: before.copyY,
						timeY: before.timeY,
						height: before.height,
					});
					expect(await page.run(`document.documentElement.scrollWidth<=innerWidth`)).toBe(true);
					await page.input("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
					await page.input("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape" });
					await page.until(`!document.querySelector('[role="menu"]')`);
				}
			});
		},
		60000,
	);
}
