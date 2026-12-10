import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { inflateSync } from "node:zlib";
import { z } from "zod";

// The desktop installers' art: the NSIS wizard sidebar and header, the MSI
// (WiX) dialog and banner, and the macOS DMG window. scripts/installer-art/
// render.mjs draws every file from the .svg next to it. These tests pin the
// sizes each installer needs, the 24-bit BMP form NSIS and WiX load, and the
// wiring in tauri.conf.json and the NSIS hooks, so a re-export at the wrong
// size fails here and not as a stretched or blank installer page. They also
// measure the clear space round the logo and the icons in the drawn files, for
// Ryu and for Ryu Island, so nothing can creep up to them or to an edge.

const repoRoot = join(import.meta.dir, "../../../..");
const desktopTauri = join(repoRoot, "apps/desktop/src-tauri");
const islandResources = join(repoRoot, "apps/island/resources");

const placeSchema = z.object({
	x: z.number(),
	y: z.number(),
	size: z.number(),
});
type Place = z.infer<typeof placeSchema>;

// Where the scenes put the logo, and how much clear space it keeps.
const scenes = z
	.object({
		LOGO_CLEAR: z.number(),
		LOGO: z.object({
			sidebar: placeSchema,
			header: placeSchema,
			dmg: placeSchema,
		}),
		WIX_BANNER_ART_X: z.number(),
	})
	.parse({
		...(await import(
			pathToFileURL(join(repoRoot, "scripts/installer-art/scenes.mjs")).href
		)),
	});

const configSchema = z.object({
	build: z.object({ beforeBundleCommand: z.string().optional() }),
	bundle: z.object({
		macOS: z.object({
			dmg: z
				.object({
					background: z.string(),
					windowSize: z.object({ width: z.number(), height: z.number() }),
					appPosition: z.object({ x: z.number(), y: z.number() }),
					applicationFolderPosition: z.object({ x: z.number(), y: z.number() }),
				})
				.optional(),
		}),
		windows: z.object({
			nsis: z.object({
				installerHooks: z.string().optional(),
				installerIcon: z.string().optional(),
				sidebarImage: z.string().optional(),
				headerImage: z.string().optional(),
			}),
			wix: z.object({
				bannerPath: z.string().optional(),
				dialogImagePath: z.string().optional(),
			}),
		}),
	}),
});

const config = configSchema.parse(
	JSON.parse(readFileSync(join(desktopTauri, "tauri.conf.json"), "utf8"))
);

/** An NSIS define such as SCALE, as the scripts write it. */
function nsisDefine(name: string): string {
	return `\${${name}}`;
}
const SCALE = nsisDefine("SCALE");
const RYU_ART_DIR = nsisDefine("RYU_ART_DIR");
const FILEDIR = nsisDefine("__FILEDIR__");

/** A file the helpers below read is not in the shape they expect. */
function mustBe(ok: boolean, message: string): asserts ok {
	if (!ok) {
		throw new Error(message);
	}
}

/** Width, height and bit depth from a BMP's BITMAPINFOHEADER. */
function bmpInfo(path: string) {
	const data = readFileSync(path);
	mustBe(data.toString("ascii", 0, 2) === "BM", `${path} is not a BMP`);
	return {
		width: data.readInt32LE(18),
		height: Math.abs(data.readInt32LE(22)),
		bits: data.readUInt16LE(28),
		compression: data.readUInt32LE(30),
	};
}

/** Width and height from a PNG's IHDR chunk. */
function pngSize(path: string) {
	const data = readFileSync(path);
	mustBe(data.toString("ascii", 1, 4) === "PNG", `${path} is not a PNG`);
	return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

interface Picture {
	/** Red, green, blue and alpha of one pixel, each 0 to 255. */
	at: (x: number, y: number) => [number, number, number, number];
	height: number;
	width: number;
}

/** The pixels of a 24-bit bottom-up BMP. */
function bmpPicture(path: string): Picture {
	const data = readFileSync(path);
	const { width, height } = bmpInfo(path);
	const row = Math.ceil((width * 3) / 4) * 4;
	return {
		width,
		height,
		at: (x, y) => {
			const i = 54 + (height - 1 - y) * row + x * 3;
			return [
				data.readUInt8(i + 2),
				data.readUInt8(i + 1),
				data.readUInt8(i),
				255,
			];
		},
	};
}

/** The pixels of an 8-bit RGB or RGBA PNG (what the renderer writes). */
function pngPicture(data: Buffer): Picture {
	mustBe(data.toString("ascii", 1, 4) === "PNG", "not a PNG");
	const width = data.readUInt32BE(16);
	const height = data.readUInt32BE(20);
	const colourType = data.readUInt8(25);
	mustBe(data.readUInt8(24) === 8, "PNG is not 8-bit");
	mustBe(colourType === 2 || colourType === 6, "PNG is not RGB or RGBA");
	mustBe(data.readUInt8(28) === 0, "PNG is interlaced");
	const bytes = colourType === 6 ? 4 : 3;
	const chunks: Buffer[] = [];
	for (let p = 8; p < data.length; ) {
		const length = data.readUInt32BE(p);
		if (data.toString("ascii", p + 4, p + 8) === "IDAT") {
			chunks.push(data.subarray(p + 8, p + 8 + length));
		}
		p += 12 + length;
	}
	const raw = inflateSync(Buffer.concat(chunks));
	const stride = width * bytes;
	const pixels = Buffer.alloc(stride * height);
	for (let y = 0; y < height; y++) {
		const filter = raw.readUInt8(y * (stride + 1));
		for (let i = 0; i < stride; i++) {
			const left = i >= bytes ? pixels.readUInt8(y * stride + i - bytes) : 0;
			const up = y > 0 ? pixels.readUInt8((y - 1) * stride + i) : 0;
			const upLeft =
				i >= bytes && y > 0
					? pixels.readUInt8((y - 1) * stride + i - bytes)
					: 0;
			let predicted = 0;
			if (filter === 1) {
				predicted = left;
			} else if (filter === 2) {
				predicted = up;
			} else if (filter === 3) {
				predicted = (left + up) >> 1;
			} else if (filter === 4) {
				const p = left + up - upLeft;
				const dl = Math.abs(p - left);
				const du = Math.abs(p - up);
				const dul = Math.abs(p - upLeft);
				predicted = dl <= du && dl <= dul ? left : du <= dul ? up : upLeft;
			}
			pixels.writeUInt8(
				(raw.readUInt8(y * (stride + 1) + 1 + i) + predicted) & 255,
				y * stride + i
			);
		}
	}
	return {
		width,
		height,
		at: (x, y) => {
			const i = y * stride + x * bytes;
			return [
				pixels.readUInt8(i),
				pixels.readUInt8(i + 1),
				pixels.readUInt8(i + 2),
				bytes === 4 ? pixels.readUInt8(i + 3) : 255,
			];
		},
	};
}

/**
 * How many pixels inside the logo's clear space show anything but the night
 * sky, and whether that space fits in the picture. The sky is a top to bottom
 * gradient, so each row of it is one colour: a star, an agent or the stage in
 * the clear space shows as a pixel that differs from its row's darkest one.
 * `shiftX` moves the place when the scene sits inside a wider picture.
 */
function logoClearSpace(
	picture: Picture,
	place: Place,
	scale: number,
	shiftX = 0
) {
	const clear = place.size * scenes.LOGO_CLEAR;
	const x0 = shiftX + place.x - place.size / 2;
	const y0 = place.y - place.size;
	const left = Math.ceil((x0 - clear) * scale);
	const top = Math.ceil((y0 - clear) * scale);
	const right = Math.floor((x0 + place.size + clear) * scale);
	const bottom = Math.floor((place.y + clear) * scale);
	const fits =
		left >= 0 && top >= 0 && right <= picture.width && bottom <= picture.height;
	// The logo's own pixels, with two more for its soft edge.
	const logoLeft = Math.floor(x0 * scale) - 2;
	const logoTop = Math.floor(y0 * scale) - 2;
	const logoRight = Math.ceil((x0 + place.size) * scale) + 2;
	const logoBottom = Math.ceil(place.y * scale) + 2;
	let drawnOn = 0;
	if (!fits) {
		return { fits, drawnOn };
	}
	for (let y = top; y < bottom; y++) {
		const row: [number, number, number, number][] = [];
		for (let x = left; x < right; x++) {
			const inLogo =
				x >= logoLeft && x < logoRight && y >= logoTop && y < logoBottom;
			if (!inLogo) {
				row.push(picture.at(x, y));
			}
		}
		const sky = [0, 1, 2].map((c) =>
			Math.min(...row.map((pixel) => pixel[c] ?? 0))
		);
		for (const pixel of row) {
			if ([0, 1, 2].some((c) => (pixel[c] ?? 0) - (sky[c] ?? 0) > 3)) {
				drawnOn += 1;
			}
		}
	}
	return { fits, drawnOn };
}

/** Every frame of an .ico whose frames are PNGs, with its size. */
function icoFrames(path: string) {
	const ico = readFileSync(path);
	mustBe(ico.readUInt16LE(2) === 1, `${path} is not an icon`);
	return Array.from({ length: ico.readUInt16LE(4) }, (_, i) => {
		const entry = 6 + 16 * i;
		const length = ico.readUInt32LE(entry + 8);
		const offset = ico.readUInt32LE(entry + 12);
		return {
			size: ico.readUInt8(entry) || 256,
			picture: pngPicture(ico.subarray(offset, offset + length)),
		};
	});
}

// The display scales the NSIS hooks swap art for, with the file suffix.
const SCALES = [
	[1, ""],
	[1.25, "-125"],
	[1.5, "-150"],
	[2, "-200"],
] as const;

// The frames in installer-icon.ico, in pixels.
const ICON_SIZES = [16, 20, 24, 32, 40, 48, 64, 256];

describe("desktop installer art", () => {
	test("tauri.conf.json points every installer at the art", () => {
		const { nsis, wix } = config.bundle.windows;
		expect(nsis.sidebarImage).toBe("windows/installer-sidebar.bmp");
		expect(nsis.headerImage).toBe("windows/installer-header.bmp");
		expect(wix.dialogImagePath).toBe("windows/wix-dialog.bmp");
		expect(wix.bannerPath).toBe("windows/wix-banner.bmp");
		for (const path of [
			nsis.sidebarImage,
			nsis.headerImage,
			wix.dialogImagePath,
			wix.bannerPath,
		]) {
			expect(existsSync(join(desktopTauri, path ?? ""))).toBe(true);
		}
	});

	test("NSIS sidebar and header exist at every display scale as 24-bit BMPs", () => {
		for (const [scale, suffix] of SCALES) {
			for (const [name, width, height] of [
				["installer-sidebar", 164, 314],
				["installer-header", 150, 57],
			] as const) {
				const info = bmpInfo(
					join(desktopTauri, "windows", `${name}${suffix}.bmp`)
				);
				expect(info).toEqual({
					width: Math.round(width * scale),
					height: Math.round(height * scale),
					bits: 24,
					compression: 0,
				});
			}
		}
	});

	test("MSI dialog and banner are WiX's 493x312 and 493x58", () => {
		expect(bmpInfo(join(desktopTauri, "windows/wix-dialog.bmp"))).toEqual({
			width: 493,
			height: 312,
			bits: 24,
			compression: 0,
		});
		expect(bmpInfo(join(desktopTauri, "windows/wix-banner.bmp"))).toEqual({
			width: 493,
			height: 58,
			bits: 24,
			compression: 0,
		});
	});

	test("the NSIS hooks swap in the art for the window's scale", () => {
		const hooks = readFileSync(
			join(desktopTauri, config.bundle.windows.nsis.installerHooks ?? ""),
			"utf8"
		);
		expect(hooks).toMatch(/^!define MUI_CUSTOMFUNCTION_GUIINIT RyuGuiInit$/m);
		expect(hooks).toMatch(
			/^!define MUI_CUSTOMFUNCTION_UNGUIINIT un\.RyuInstallerArtForScale$/m
		);
		expect(hooks).toMatch(/^!define MUI_HEADERIMAGE_RIGHT$/m);
		// The hooks name the scaled files by suffix; each must be one drawn above.
		for (const [, suffix] of SCALES.slice(1)) {
			expect(hooks).toContain(`"${suffix}"`);
		}
		expect(hooks).toContain(`installer-sidebar${SCALE}.bmp`);
		expect(hooks).toContain(`installer-header${SCALE}.bmp`);
	});

	test("setup and uninstaller use the icon with clear space, at every size", () => {
		expect(config.bundle.windows.nsis.installerIcon).toBe(
			"windows/installer-icon.ico"
		);
		const hooks = readFileSync(
			join(desktopTauri, config.bundle.windows.nsis.installerHooks ?? ""),
			"utf8"
		);
		expect(hooks).toContain(
			`!define MUI_UNICON "${RYU_ART_DIR}\\installer-icon.ico"`
		);
		const frames = icoFrames(join(desktopTauri, "windows/installer-icon.ico"));
		expect(frames.map((frame) => frame.size)).toEqual(ICON_SIZES);
	});

	test("the DMG window fits its 660x400 background and puts the icons in its slots", () => {
		const dmg = config.bundle.macOS.dmg;
		expect(dmg?.background).toBe("macos/dmg-background.tiff");
		expect(pngSize(join(desktopTauri, "macos/dmg-background.png"))).toEqual({
			width: 660,
			height: 400,
		});
		expect(pngSize(join(desktopTauri, "macos/dmg-background@2x.png"))).toEqual({
			width: 1320,
			height: 800,
		});
		// 400 px of picture plus Finder's 28 px title bar.
		expect(dmg?.windowSize).toEqual({ width: 660, height: 428 });
		expect(dmg?.appPosition).toEqual({ x: 170, y: 196 });
		expect(dmg?.applicationFolderPosition).toEqual({ x: 490, y: 196 });
		// The TIFF Finder reads is joined from the PNGs before bundling.
		expect(config.build.beforeBundleCommand).toBe(
			"bun scripts/dmg-background.mjs"
		);
		expect(
			existsSync(join(repoRoot, "apps/desktop/scripts/dmg-background.mjs"))
		).toBe(true);
	});
});

describe("Ryu Island installer art", () => {
	const builder = readFileSync(
		join(repoRoot, "apps/island/electron-builder.yml"),
		"utf8"
	);

	test("electron-builder.yml points the wizard and the uninstaller at the art", () => {
		for (const line of [
			"installerSidebar: resources/installer-sidebar.bmp",
			"uninstallerSidebar: resources/installer-sidebar.bmp",
			"installerHeader: resources/installer-header.bmp",
			"installerIcon: resources/installer-icon.ico",
			"uninstallerIcon: resources/installer-icon.ico",
			"include: resources/installer-languages.nsh",
			"background: resources/dmg-background.png",
		]) {
			expect(builder).toContain(`  ${line}\n`);
		}
		// The art is for the installers only: it stays out of the app package.
		expect(builder).toContain('  - "!resources/installer-*"');
		expect(builder).toContain('  - "!resources/dmg-background*"');
	});

	test("the wizard swaps in the art for the window's scale", () => {
		const languages = readFileSync(
			join(islandResources, "installer-languages.nsh"),
			"utf8"
		);
		expect(languages).toContain(`!include "${FILEDIR}\\installer-art.nsh"`);
		const art = readFileSync(
			join(islandResources, "installer-art.nsh"),
			"utf8"
		);
		// The functions with System::Call compile inside customHeader, after
		// electron-builder's !addplugindir, or makensis stops on a plugin
		// conflict.
		const header = languages.slice(
			languages.indexOf("!macro customHeader"),
			languages.indexOf("!macroend")
		);
		expect(header).toContain("!insertmacro RYU_ART_FUNCTIONS");
		const outsideFunctions = art.slice(
			0,
			art.indexOf("!macro RYU_ART_FUNCTIONS")
		);
		expect(outsideFunctions).not.toMatch(/^\s*Function /m);
		for (const [scale, suffix] of SCALES) {
			if (suffix) {
				expect(art).toContain(`!insertmacro RYU_ART_SWAP "${suffix}"`);
			}
			for (const [name, width, height] of [
				["installer-sidebar", 164, 314],
				["installer-header", 150, 57],
			] as const) {
				expect(bmpInfo(join(islandResources, `${name}${suffix}.bmp`))).toEqual({
					width: Math.round(width * scale),
					height: Math.round(height * scale),
					bits: 24,
					compression: 0,
				});
			}
		}
		expect(art).toContain(`installer-sidebar${SCALE}.bmp`);
		expect(art).toContain(`installer-header${SCALE}.bmp`);
	});

	test("the DMG background is 660x400 with a copy at double size", () => {
		expect(pngSize(join(islandResources, "dmg-background.png"))).toEqual({
			width: 660,
			height: 400,
		});
		expect(pngSize(join(islandResources, "dmg-background@2x.png"))).toEqual({
			width: 1320,
			height: 800,
		});
	});
});

describe("installer art clear space", () => {
	const clearAndInside = { fits: true, drawnOn: 0 };

	test("the logo keeps half its height clear in every wizard picture", () => {
		expect(scenes.LOGO_CLEAR).toBe(0.5);
		for (const dir of [join(desktopTauri, "windows"), islandResources]) {
			for (const [scale, suffix] of SCALES) {
				expect(
					logoClearSpace(
						bmpPicture(join(dir, `installer-sidebar${suffix}.bmp`)),
						scenes.LOGO.sidebar,
						scale
					)
				).toEqual(clearAndInside);
				expect(
					logoClearSpace(
						bmpPicture(join(dir, `installer-header${suffix}.bmp`)),
						scenes.LOGO.header,
						scale
					)
				).toEqual(clearAndInside);
			}
		}
	});

	test("the logo keeps its clear space in the MSI dialog and banner", () => {
		expect(
			logoClearSpace(
				bmpPicture(join(desktopTauri, "windows/wix-dialog.bmp")),
				scenes.LOGO.sidebar,
				1
			)
		).toEqual(clearAndInside);
		expect(
			logoClearSpace(
				bmpPicture(join(desktopTauri, "windows/wix-banner.bmp")),
				scenes.LOGO.header,
				1,
				scenes.WIX_BANNER_ART_X
			)
		).toEqual(clearAndInside);
	});

	test("the logo keeps its clear space in the DMG windows", () => {
		for (const dir of [join(desktopTauri, "macos"), islandResources]) {
			for (const [scale, suffix] of [
				[1, ""],
				[2, "@2x"],
			] as const) {
				expect(
					logoClearSpace(
						pngPicture(readFileSync(join(dir, `dmg-background${suffix}.png`))),
						scenes.LOGO.dmg,
						scale
					)
				).toEqual(clearAndInside);
			}
		}
	});

	test("the check sees a star, an agent or the stage in the clear space", () => {
		const header = bmpPicture(
			join(desktopTauri, "windows/installer-header.bmp")
		);
		// Moved 30 px right, the logo's clear space would run into the stage.
		const moved = { ...scenes.LOGO.header, x: scenes.LOGO.header.x + 30 };
		expect(logoClearSpace(header, moved, 1).drawnOn).toBeGreaterThan(0);
		// At twice the size it would not fit in the strip at all.
		const large = { ...scenes.LOGO.header, size: scenes.LOGO.header.size * 2 };
		expect(logoClearSpace(header, large, 1).fits).toBe(false);
	});

	test("no icon frame touches its edge: a tenth of the size is clear all round", () => {
		for (const path of [
			join(desktopTauri, "windows/installer-icon.ico"),
			join(islandResources, "installer-icon.ico"),
		]) {
			const frames = icoFrames(path);
			expect(frames.map((frame) => frame.size)).toEqual(ICON_SIZES);
			for (const { size, picture } of frames) {
				expect([picture.width, picture.height]).toEqual([size, size]);
				const clear = Math.floor(size / 10);
				let inClearSpace = 0;
				for (let y = 0; y < size; y++) {
					for (let x = 0; x < size; x++) {
						const edge = Math.min(x, y, size - 1 - x, size - 1 - y);
						if (edge < clear && picture.at(x, y)[3] !== 0) {
							inClearSpace += 1;
						}
					}
				}
				expect({ size, inClearSpace }).toEqual({ size, inClearSpace: 0 });
				// The icon itself is there: its middle is solid.
				const middle = Math.floor(size / 2);
				expect(picture.at(middle, middle)[3]).toBe(255);
			}
		}
	});
});
