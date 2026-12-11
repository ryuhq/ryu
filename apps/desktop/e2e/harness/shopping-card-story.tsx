// Standalone browser story for the in-chat shopping shortlist card
// (`shopping.shortlist`): the REAL `ShoppingTool` in every state a chat can
// show it in.
//
// What needs a browser and not a unit test:
//
//   1. Layout. A row holds a checkbox, a name with a badge, a price line, the
//      store with the host the link opens, a note and the "Open store" link.
//      Whether that row wraps cleanly at phone width, and whether a long
//      product name or host breaks instead of widening the card, is geometry.
//   2. Both themes. The card uses the shared card and muted tokens; only a
//      painted page shows whether the host and the sold out label stay
//      readable in dark.
//   3. The keyboard. Whether Tab reaches each checkbox and link in reading
//      order and Space ticks an option needs real focus handling.
//
// Nothing here leaves the page. The follow-up channel is a recording fake and
// the spec never follows a store link. The hosts are the reserved
// documentation names (example.com, example.org, example.net).
//
// HARNESS LIMIT: the chat that would send the follow-up is a recording fake.
// The wiring into the transcript is covered by `tool-renderer.tsx` and the
// unit tests beside the card.

import { writeShortlistDecision } from "@ryu/blocks/desktop/agent-elements/tools/shopping-tool.ts";
import { ShoppingTool } from "@ryu/blocks/desktop/agent-elements/tools/shopping-tool.tsx";
import { type ReactNode, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/index.css";

const HEADPHONES = {
	items: [
		{
			availability: "in_stock",
			currency: "SGD",
			name: "Aria Pro wireless headphones, noise cancelling",
			note: "Longest battery life of the three: 30 hours.",
			price: "349.90",
			rating: 4.6,
			review_count: 1280,
			store: "Example Audio",
			url: "https://audio.example.com/products/aria-pro?color=black",
		},
		{
			availability: "out_of_stock",
			currency: "SGD",
			name: "Aria Lite",
			price: "199.00",
			rating: 4.2,
			review_count: 1,
			store: "Sound Corner",
			url: "https://www.example.org/p/aria-lite",
		},
		{
			name: "Studio One",
			note: "The price depends on the colour, so check it on the page.",
			store: "Hi-Fi Haus",
			url: "https://store.example.net/studio-one",
		},
	],
	recommended: 1,
	summary:
		"All three ship to Singapore. The first has the longest battery life. The second is the cheapest but is sold out today.",
	title: "Noise cancelling headphones under SGD 400",
};

// The most a card may carry: six options, each with long text and a long
// host, to show that a row wraps and never widens the card.
const CROWDED = {
	items: Array.from({ length: 6 }, (_, index) => ({
		availability: index % 2 === 0 ? "in_stock" : "unknown",
		currency: "JPY",
		name: `${"Long product name ".repeat(6)}${index + 1}`,
		note: "A note that is long enough to wrap onto a second line at phone width, with no hard break in it.",
		price: "1234567",
		rating: 3.5,
		review_count: 98_765_432,
		store: "A store with a rather long trading name Pte. Ltd.",
		url: `https://a-very-long-store-subdomain.product-pages.shop.example.com/item/${index + 1}`,
	})),
	title: "Six options with long names",
};

const CHOSEN_CALL_ID = "story-chosen";
const NONE_CALL_ID = "story-none";

function Pane({
	children,
	id,
	label,
}: {
	children: ReactNode;
	id: string;
	label: string;
}) {
	return (
		<section className="flex flex-col gap-2" data-testid={id}>
			<h2 className="text-muted-foreground text-xs">{label}</h2>
			{children}
		</section>
	);
}

function App() {
	const [followUps, setFollowUps] = useState<string[]>([]);
	const failedOnce = useRef(false);
	const onFollowUp = (text: string) => {
		setFollowUps((current) => [...current, text]);
	};
	// The first try fails the way a dropped connection would; the retry works.
	const onFlakyFollowUp = (text: string) => {
		if (!failedOnce.current) {
			failedOnce.current = true;
			return Promise.reject(new Error("The chat is offline."));
		}
		onFollowUp(text);
		return Promise.resolve();
	};
	return (
		<div className="min-h-screen bg-background p-4 text-foreground sm:p-6">
			<div className="mx-auto flex max-w-2xl flex-col gap-6">
				<Pane id="story-open" label="Open, three options">
					<ShoppingTool
						onFollowUp={onFollowUp}
						part={{
							input: HEADPHONES,
							state: "output-available",
							toolCallId: "story-open",
						}}
					/>
				</Pane>
				<Pane id="story-chosen" label="After Send my choice">
					<ShoppingTool
						onFollowUp={onFollowUp}
						part={{
							input: HEADPHONES,
							state: "output-available",
							toolCallId: CHOSEN_CALL_ID,
						}}
					/>
				</Pane>
				<Pane id="story-none" label="After None of these">
					<ShoppingTool
						onFollowUp={onFollowUp}
						part={{
							input: HEADPHONES,
							state: "output-available",
							toolCallId: NONE_CALL_ID,
						}}
					/>
				</Pane>
				<Pane id="story-flaky" label="The answer could not be sent">
					<ShoppingTool
						onFollowUp={onFlakyFollowUp}
						part={{
							input: HEADPHONES,
							state: "output-available",
							toolCallId: "story-flaky",
						}}
					/>
				</Pane>
				<Pane id="story-read-only" label="Chat without a follow-up channel">
					<ShoppingTool
						part={{
							input: HEADPHONES,
							state: "output-available",
							toolCallId: "story-read-only",
						}}
					/>
				</Pane>
				<Pane id="story-crowded" label="Six options, long text">
					<ShoppingTool
						onFollowUp={onFollowUp}
						part={{
							input: CROWDED,
							state: "output-available",
							toolCallId: "story-crowded",
						}}
					/>
				</Pane>
				<Pane id="story-refused" label="A call Core refused">
					<ShoppingTool
						onFollowUp={onFollowUp}
						part={{
							input: HEADPHONES,
							state: "output-error",
							toolCallId: "story-refused",
						}}
					/>
				</Pane>
				<Pane id="story-streaming" label="While the agent is still writing">
					<ShoppingTool
						part={{ input: { title: "Noise" }, state: "input-streaming" }}
					/>
				</Pane>
				<Pane id="story-recorded" label="What the card told the agent">
					<ul data-testid="story-follow-ups">
						{followUps.map((text) => (
							<li key={text}>{text}</li>
						))}
					</ul>
				</Pane>
			</div>
		</div>
	);
}

// Every load starts from the same choices: two cards already closed, the rest
// open, whatever the previous run clicked.
localStorage.clear();
writeShortlistDecision(CHOSEN_CALL_ID, { kind: "chosen", positions: [1, 3] });
writeShortlistDecision(NONE_CALL_ID, { kind: "none" });

// `?theme=dark` paints the dark tokens from the first frame, so a screenshot
// never catches a colour transition half way.
if (new URLSearchParams(window.location.search).get("theme") === "dark") {
	document.documentElement.classList.add("dark");
}

const root = document.getElementById("root");
if (root) {
	createRoot(root).render(<App />);
}
