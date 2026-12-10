import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { gazeToward, ReleaseMark } from "./release-mark.tsx";

test("the eyes turn toward the pointer and look only part of the way when it is close", () => {
	const right = gazeToward(0, 0, 400, 0);
	expect(right.x).toBeCloseTo(1);
	expect(right.y).toBeCloseTo(0);
	const up = gazeToward(0, 0, 0, -400);
	expect(up.y).toBeCloseTo(-1);
	const near = gazeToward(0, 0, 40, 0);
	expect(near.x).toBeCloseTo(0.25);
	expect(gazeToward(10, 10, 10, 10)).toEqual({ x: 0, y: 0 });
});

test("the mark is the painted body with two eyes over it, at the requested size", () => {
	const html = renderToStaticMarkup(<ReleaseMark size={28} />);
	expect(html).toContain("data-release-mark");
	expect(html).toContain('src="/content/release/pdoom/ryu-body.webp"');
	expect(html).toContain('aria-hidden="true"');
	expect(html.match(/<span class="[^"]*eye/g)).toHaveLength(2);
	expect(html).toContain("height:28px");
});
