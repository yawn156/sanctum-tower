import path from "node:path";
import { WIKIRU_CACHE_DIR } from "../config.js";
import type { Character } from "../types.js";
import { downloadFileCached, fileExists } from "../utils/cache.js";

const MIRAHEZE_API_BASE = "https://bluearchive.wiki/w/api.php";

const MIRAHEZE_PORTRAIT_FILES: Record<string, string> = {
  "npc:kaiteng": "File:Kaiten_Green_00.png",
  "npc:kaitenp": "File:Kaiten_Pink_00.png",
  "npc:kaitenb": "File:Kaiten_Black_00.png",
  "npc:kaitenr": "File:Kaiten_Red_00.png",
  "npc:niyaniya": "File:Professor_Smug_00.png",
  "npc:president": "File:Kaiser_Corporation_President_00.png",
  "npc:general": "File:Kaiser_PMC_General_00.png",
  "npc:golconde": "File:Golconde_00.png",
  "npc:master_shiba": "File:Shiba_Seki_Ramen_Master_00.png",
  "npc:djbob": "File:DJ_BoB_00.png",
  "npc:donarancino": "File:Don_Arancino_00.png",
  "npc:gsc_president": "File:Student_Council_President_00.png",
  "npc:gsc_president_false": "File:Student_Council_President_(False)_00.png",
};

function npcIdToFilename(charId: string): string {
  const slug = charId.replace(/^npc:/, "").replace(/[^a-z0-9_-]/gi, "_");
  return `${slug}.png`;
}

function getMirahezeFileTitle(ch: Character): string {
  return (
    MIRAHEZE_PORTRAIT_FILES[ch.id] ??
    `File:${ch.name.en.replace(/ /g, "_")}_00.png`
  );
}

interface MediaWikiImageInfoResponse {
  query?: {
    normalized?: Array<{ from: string; to: string }>;
    pages?: Record<
      string,
      {
        title?: string;
        imageinfo?: Array<{
          url?: string;
          thumburl?: string;
        }>;
      }
    >;
  };
}

export async function fetchNpcPortraits(
  characters: Character[],
  opts: { refresh?: boolean } = {}
): Promise<{
  total: number;
  cached: number;
  fetched: number;
  missing: number;
  failed: number;
}> {
  const portraitsDir = path.join(WIKIRU_CACHE_DIR, "npc_portraits");
  let cached = 0;
  let fetched = 0;
  let missing = 0;
  let failed = 0;

  const npcs = characters.filter(
    (ch) => ch.kind === "npc" && !ch.defaultImages.portrait
  );
  const total = npcs.length;

  const toFetch: Array<{ ch: Character; filename: string; cachePath: string; title: string }> = [];
  for (const ch of npcs) {
    const filename = npcIdToFilename(ch.id);
    const cachePath = path.join(portraitsDir, filename);
    if (!opts.refresh && (await fileExists(cachePath))) {
      ch.defaultImages.portrait = `/images/npc/portraits/${filename}`;
      cached++;
    } else {
      toFetch.push({
        ch,
        filename,
        cachePath,
        title: getMirahezeFileTitle(ch),
      });
    }
  }

  for (let i = 0; i < toFetch.length; i += 40) {
    const batch = toFetch.slice(i, i + 40);
    const titlesParam = batch.map((b) => b.title).join("|");
    const apiUrl = `${MIRAHEZE_API_BASE}?action=query&titles=${encodeURIComponent(
      titlesParam
    )}&prop=imageinfo&iiprop=url|size&iiurlheight=800&format=json`;

    const urlByTitle = new Map<string, string>();
    try {
      const res = await fetch(apiUrl, {
        headers: { "User-Agent": "SanctumTowerPipeline/0.1" },
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as MediaWikiImageInfoResponse;
      const normMap = new Map<string, string>();
      for (const n of data.query?.normalized ?? []) {
        normMap.set(n.to.toLowerCase(), n.from.toLowerCase());
      }
      for (const page of Object.values(data.query?.pages ?? {})) {
        const info = page.imageinfo?.[0];
        const imgUrl = info?.thumburl || info?.url;
        if (!page.title || !imgUrl) continue;
        const lower = page.title.toLowerCase();
        urlByTitle.set(lower, imgUrl);
        const orig = normMap.get(lower);
        if (orig) urlByTitle.set(orig, imgUrl);
      }
    } catch {
      failed += batch.length;
      continue;
    }

    for (const item of batch) {
      const imgUrl = urlByTitle.get(item.title.toLowerCase());
      if (!imgUrl) {
        missing++;
        continue;
      }
      try {
        const res = await downloadFileCached(imgUrl, item.cachePath, {
          refresh: opts.refresh,
          delayMs: 120,
        });
        if (res.fromCache) cached++;
        else fetched++;
        item.ch.defaultImages.portrait = `/images/npc/portraits/${item.filename}`;
      } catch {
        failed++;
      }
    }
  }

  return { total, cached, fetched, missing, failed };
}
