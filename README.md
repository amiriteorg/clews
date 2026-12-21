<img src="assets/icon.svg" width="64" height="64" alt="">

# Clews

The shortest causal path between any two concepts. Not hyperlinks: causation. Pick two things and fly along the red thread between them, with a Wikipedia sentence behind every step. Live at [clews.app](https://clews.app).

> Treaty of Versailles → V-2 rocket → Ballistic missile → Sputnik 1 → DARPA → Internet

```
npm install
npm start            # http://localhost:4173
npm test
```

Needs Node 24 or later, which runs the TypeScript directly. There is no build step.

The brand kit is in [brand/index.html](brand/index.html). `npm start` doesn't serve it; open it through any static server.

## How it finds an answer

There are two graphs. The **checked graph** (`web/graph.json`) is small, and every link in it has been read by a model. The **leads** (`data/leads`) cover all of Wikipedia, and nobody has checked them.

1. The page looks in the checked graph first. That takes milliseconds and needs no server.
2. If there is no chain, the server searches the leads for the likeliest ones.
3. A model reads the sentence behind each link on those chains. Links that don't hold snap, and the search goes round them, until one chain holds from end to end. The live server does this with DeepSeek for everyone, and keeps what it finds.
4. When the server has no model, or a visitor has used up the day's checks, the lead is shown as a dotted thread and called unchecked.

Visitors connect their own model on the page: DeepSeek, OpenAI, Anthropic, Gemini, OpenRouter and others, or Ollama and LM Studio on their own computer. The page calls it directly, so a key never reaches the server, and what it finds stays in that browser.

### Making the leads

No model and no requests to Wikipedia, only its dump. `src/cues.ts` finds sentences that say one linked thing caused another, and reads kinds and dates from categories and infoboxes.

```
bzcat *-multistream-index.txt.bz2 | cut -d: -f1 | uniq | gzip > offsets.gz
node src/scan.ts enwiki-…-pages-articles-multistream.xml.bz2 offsets.gz scan 20
node src/leads.ts scan data/leads src/scorer.json
```

`src/scorer.json` says how likely each kind of sentence is to hold up. To train it again, run `leads.ts` without it, then `node src/judge.ts <out>/sample.jsonl src/scorer.json`. That has a model mark about 1,400 leads, for about 5 cents.

### The second opinion

Two different models have to agree before a link is part of a solid thread, and every one of the 733,000 leads has been rated. [Jev](https://docs.typesafe.ai) is a decision model: it picks one of a few answers, says how likely each is, and writes nothing. That makes it cheap enough to ask about a lead before anybody needs it.

```
JEV_API_KEY_FILE=… node src/rate.ts data/leads 733114     # every lead, best first, about 600 a second, $9.41
JEV_API_KEY_FILE=… node src/rate.ts web/graph.json        # the checked graph; takes out what has no support, $0.19
```

The ratings go in `data/leads/j.bin`. The search skips leads rated under 0.2 and prefers the ones rated high. DeepSeek then reads what is left on a chain. In a blind reading of links the two disagreed on, DeepSeek was right about 2 of 28 it had passed alone, and none of the 19 that Jev put under 0.2. Where they agreed, about 21 of 30 were right.

Both were told to judge what a sentence says, so both passed the plot of a sitcom and a book's theory about where a pandemic came from. The check now turns down fiction and fringe claims by name, and still lets through what historians propose. Ten such sentences came out of the checked graph.

### Seeing all of it

`/see` is a page of its own with three views of the checked graph, made of the same threads, so that changing the view moves every thread to its new place:

- **Ripple**: everything one thing led to, or came from, ring by ring. `web/spread.js` finds it by the rules of a chain, so every thread in it opens as a case on the main page.
- **Ball**: the whole graph wound into a ball by date.
- **Reach**: history as a line, with an arc from every cause to its effect.

It uses three.js, which only loads there. `npm run three` packs the parts it needs into `web/vendor/three.js` (140 KB compressed).

### The space

Every concept in the leads is a point in it, 317,000 in all. `src/field.ts` places them when the server starts: along the axis by date, and across it near whatever they are joined to. The page draws them with WebGL 2 and no library, at the full rate of a 105 Hz screen on a laptop's built-in graphics.

### The search box

It also understands descriptions, such as "nuclear disaster in ukraine". `src/meaning.ts` averages word vectors from [potion-retrieval-32M](https://huggingface.co/minishlab/potion-retrieval-32M) (MIT) over what each concept is, and over what it caused or came from. There is no vector database: the server places the 60,000 best-known concepts when it starts, in a few seconds. Put `model.safetensors` and `tokenizer.json` in `data/meaning`. Without them, the box finds names only.

Vectors only help you find a concept. They never suggest a cause, because things that are alike didn't necessarily cause each other.

### Making the checked graph

`src/cli.ts` reads whole articles with a model, which finds more than the scan does. Each stage saves to `data/causal.db`, so a run can be stopped and resumed.

| Stage | What happens |
|---|---|
| Read | Wikitext in batches of 20. Keeps the lead and the paragraphs densest in causal language, up to 16,000 characters an article. |
| Extract | A model reads each article twice, once for what its subject led to and once for what led to it. A claim whose quote isn't in the article word for word is thrown out in code. |
| Identify | Titles are resolved through redirects. Each concept gets one kind (event, development, phenomenon, person, place) and its dates. |
| Review | Another pass sees only the link and its quote, and refuses links that aren't causal, run backwards, or name the wrong concept. |
| Grow | The concepts that other articles mention most, but that haven't been read, are read next. |

```
export LLM_API_KEY=...                              # DeepSeek by default
npm run cw -- grow 2000                             # keep reading until 2,000 articles are in, then rebuild
npm run cw -- dig "Black Death" "Photography"       # read what lies between two concepts until a chain joins them
npm run cw -- path "World War I" "Bitcoin" 6
npm run cw -- stats                                 # coverage, rejections, spend, how often random pairs connect
```

| Variable | Use |
|---|---|
| `LLM_API_KEY` | For the server: checks leads for every visitor, and keeps the results for everyone. Without it, visitors use their own model or see unchecked leads. |
| `LLM_API_KEY_FILE` | The same key in a file, so that it isn't in the server's environment. |
| `CHECKS_PER_DAY` | How many links the server's model may check in a day, 5,000 by default. |
| `CHECKS_PER_VISITOR` | How many of those one visitor may use, 500 by default. Addresses are held in memory until midnight UTC and never written down. |
| `VISITOR_HEADER` | The header a proxy puts the visitor's address in, `cf-connecting-ip` behind Cloudflare. |
| `LLM_BASE_URL`, `LLM_MODEL` | Any OpenAI-compatible endpoint. Defaults to `deepseek-flash`. |
| `LLM_OFFPEAK` | Set to `1` for big runs: requests wait for DeepSeek's off-peak hours, at half the price. |
| `WIKI_TOKEN` or `WIKI_CONTACT` | For `cli.ts`: raises Wikipedia's limit from 10 to 200 requests a minute. |
| `PORT`, `HOST`, `DATA` | `4173`, `127.0.0.1` and `data` by default. |
| `PUBLIC_URL` | The site's own address, such as `https://clews.app`. Also sends plain http to https. |

## What makes a chain causal

A path through a graph of true causal claims can still be nonsense, so `web/search.js` enforces three rules:

1. **Time moves forward.** The search carries how late the chain has got, so an undated concept can't smuggle it back a century.
2. **Weakening ends a chain.** The Black Death weakened feudalism, so it can't then act through the feudalism it weakened.
3. **No leaps.** A chain can't go on through a concept it didn't bring about. Roman inflation and Weimar inflation are different events, so *Inflation* can't join them. If nothing stricter exists, one leap is allowed, and the headline says so.

People can start a chain but not sit inside one, and places are left out: both would join unrelated things.

## Deploy

clews.app runs on one server as two containers, the app and its own Cloudflare Tunnel, so the machine has no port open for it. Everything is in `/opt/clews` there.

```
sh deploy/push.sh root@your-server        # copy, build, restart. Leads and checked links stay where they are
```

Scripts and styles have the release in their address (`/v/…/app.js`), so visitors always get a matching set. Cloudflare would otherwise keep old ones for four hours.

The tunnel's token is in `/opt/clews/tunnel.token` and the model's key in `/opt/clews/llm.key`, and nowhere else. Take the key out of `compose.yml` to turn checking off. New leads go in `/opt/clews/data/leads`, followed by `docker compose restart app`.

`web/` also works by itself on any static host, with addresses like `#treaty-of-versailles--internet--5` and only the checked graph.

## Limits

- About 87% of the checked graph's links were right in a sample of 100, before the second model took out another 10%. A long chain multiplies that, so read it as a story with real parts, not a proof.
- A link about a change to something can pass for its origin.
- The scan only sees causes that a sentence states between two named things. It misses what an article spreads over a paragraph.
- Unchecked leads never start from a person who may be alive.

Quotes and descriptions are from Wikipedia under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The typeface is Familjen Grotesk under the [SIL Open Font License](brand/OFL.txt).
