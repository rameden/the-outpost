// The Parts Catalog's site (docs/parts.html): the page round the cards. scripts/parts-site.ts turns
// this into plain script and writes it into the page, after the catalog's own bundle, so React and
// every part are already on the window (window.React, window.ReactDOM, window.PartCatalog).
//
// The page's frame is built from the catalog's parts (TopBar, NavList, Input, Select, IconButton,
// Stat, Disclosure, Breadcrumb). Each card is the catalog's own preview, run in a frame of its own
// with the catalog's stylesheet and bundle, as the catalog shows it: a card that opens a dialog or
// traps Tab does so inside its frame and leaves the page alone.
(function () {
  const PC = window.PartCatalog;
  const { useState, useEffect, useLayoutEffect, useRef, useMemo } = React;
  const text = (id) => document.getElementById(id).textContent;
  const DATA = JSON.parse(text("ps-data"));
  const PARTS_CSS = text("ps-parts-css"), PARTS_JS = text("ps-parts-js");
  const GROUPS = DATA.groups, CARDS = DATA.cards;
  const ORDER = GROUPS.flatMap((g) => g.cards);
  const groupOf = (name) => GROUPS.find((g) => g.id === CARDS[name].group);
  const two = (n) => String(n).padStart(2, "0");
  // Where the Tour and the landing page are from here. They're plain links in the page (#ps-links),
  // files beside this one, so whatever serves the page can point them at its own addresses.
  const linkTo = (name) => document.querySelector("#ps-links [data-to=" + name + "]").getAttribute("href");
  const TOUR = linkTo("tour"), PROMO = linkTo("promo");

  // The look: light or dark, and one of the catalog's palettes. Kept in this browser; the palette
  // under the catalog's own key, which every card reads, so the Theme packs card and the picker
  // in the top bar are one switch.
  const THEME_KEY = "pc-catalog-theme";
  const keep = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage closed: this visit still shows it */ } };
  const isPalette = (v) => PC.PALETTES.some((p) => p.id === v);
  const root = document.documentElement;
  const look = { theme: root.getAttribute("data-theme") === "dark" ? "dark" : "light", palette: isPalette(root.getAttribute("data-palette")) ? root.getAttribute("data-palette") : "camp" };
  const watchers = new Set(), frames = new Set();
  const dress = (el) => { el.setAttribute("data-theme", look.theme); PC.applyPalette(look.palette, el); };
  function setLook(next) {
    if ((next.theme ?? look.theme) === look.theme && (next.palette ?? look.palette) === look.palette) return;
    Object.assign(look, next);
    dress(root);
    keep(THEME_KEY, look.theme);
    keep(PC.CATALOG_PALETTE_KEY, look.palette);
    frames.forEach((f) => { const el = f.contentDocument && f.contentDocument.documentElement; if (el) dress(el); });
    watchers.forEach((f) => f());
  }
  function useLook() {
    const [, tick] = useState(0);
    useEffect(() => { const f = () => tick((n) => n + 1); watchers.add(f); return () => { watchers.delete(f); }; }, []);
    return look;
  }

  // Where you are: #/ (overview), #/guidelines, #/tokens, #/g/<group>, #/c/<card>. A third part is
  // a place on that page to scroll to (#/g/layout/Plate, #/guidelines/motion).
  function readRoute() {
    const [page = "", a = "", b = ""] = decodeURIComponent(location.hash.replace(/^#\/?/, "")).split("/");
    if (page === "g" && GROUPS.some((g) => g.id === a)) return { page: "group", id: a, at: b };
    if (page === "c" && CARDS[a]) return { page: "card", id: a, at: "" };
    if (page === "guidelines" || page === "tokens") return { page, id: "", at: a };
    return { page: "home", id: "", at: "" };
  }
  function useRoute() {
    const [route, setRoute] = useState(readRoute);
    useEffect(() => { const f = () => setRoute(readRoute()); addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []);
    return route;
  }
  const go = (hash) => { location.hash = hash; };

  // A card's preview in a frame of its own. The frame is made when the card comes near the window,
  // and kept. Until someone clicks or types in it, the card can't take the keyboard or scroll the
  // page to itself: a dialog that opens focused would otherwise pull the page down to it.
  const GUARD = "(function(){var on=false,f=HTMLElement.prototype.focus,s=Element.prototype.scrollIntoView;" +
    "addEventListener('pointerdown',function(){on=true},true);addEventListener('keydown',function(){on=true},true);" +
    "HTMLElement.prototype.focus=function(o){if(on)return f.call(this,o)};" +
    "Element.prototype.scrollIntoView=function(o){if(on)return s.call(this,o)};})();";
  const END = "</" + "script>";
  const frameDoc = (card) => "<!doctype html><html lang=\"en\" data-theme=\"" + look.theme + "\"" + (look.palette === "camp" ? "" : " data-palette=\"" + look.palette + "\"") +
    "><head><meta charset=\"utf-8\"><style>" + PARTS_CSS + "</style><style>html,body{margin:0}</style><script>" + GUARD + END +
    "<script>" + PARTS_JS + END + "</head><body>" + card.html.replace(/\/_blob\/([a-f0-9]+)/g, (all, id) => DATA.blobs[id] || all) + "</body></html>";

  function Frame({ card, title, bare }) {
    const box = useRef(null), frame = useRef(null);
    const [near, setNear] = useState(false);
    const [width, setWidth] = useState(0);
    useEffect(() => {
      const seen = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setNear(true); seen.disconnect(); } }, { rootMargin: "500px 0px" });
      seen.observe(box.current);
      const sized = new ResizeObserver(() => setWidth(box.current.clientWidth));
      sized.observe(box.current);
      return () => { seen.disconnect(); sized.disconnect(); };
    }, []);
    const doc = useMemo(() => (near ? frameDoc(card) : null), [near, card]);
    useEffect(() => {
      const f = frame.current;
      if (!f) return;
      frames.add(f);
      return () => { frames.delete(f); };
    }, [doc]);
    // Once it has loaded: the look as it is by now, and a watch for a palette picked inside the card.
    const loaded = () => {
      const el = frame.current && frame.current.contentDocument && frame.current.contentDocument.documentElement;
      if (!el) return;
      dress(el);
      new MutationObserver(() => { const p = el.getAttribute("data-palette") || "camp"; if (isPalette(p)) setLook({ palette: p }); })
        .observe(el, { attributes: true, attributeFilter: ["data-palette"] });
    };
    // A card drawn for a wide page is shown whole, scaled down to the room there is.
    const made = card.w || 640, scale = width && width < made ? width / made : 1;
    return (
      <div ref={box} className={"ps-frame" + (bare ? " ps-frame--bare" : "")} style={{ height: Math.round(card.h * scale) }}>
        {doc && <iframe ref={frame} title={title} srcDoc={doc} onLoad={loaded}
          style={{ width: scale < 1 ? made : "100%", height: card.h, transform: scale < 1 ? "scale(" + scale + ")" : undefined }} />}
      </div>
    );
  }

  const Html = ({ html, className }) => <div className={className} dangerouslySetInnerHTML={{ __html: html }} />;

  function Card({ name, alone }) {
    const card = CARDS[name];
    return (
      <section className="ps-card" id={"at-" + name}>
        <header className="ps-card__head">
          <h2>{alone ? card.title : <a href={"#/c/" + name}>{card.title}</a>}</h2>
          {card.title.replace(/\s/g, "").toLowerCase() !== name.toLowerCase() && <span className="ps-card__name">{name}</span>}
          {!alone && <span className="ps-card__tools"><PC.IconButton icon="expand" label={"Open " + card.title + " on its own"} onClick={() => go("/c/" + name)} /></span>}
        </header>
        {card.sub && <p className="ps-card__sub">{card.sub}</p>}
        {card.lead && <Html className="ps-card__lead" html={card.lead} />}
        <Frame card={card} title={card.title + ", live"} />
        {card.notes && (alone
          ? <Html className="pc-prose ps-text" html={card.notes} />
          : <PC.Disclosure summary="Notes" meta="How it's drawn and how to use it"><Html className="pc-prose ps-text" html={card.notes} /></PC.Disclosure>)}
      </section>
    );
  }

  function Foot() {
    const at = DATA.changed ? new Date(DATA.changed) : null;
    const day = at && !isNaN(at) ? two(at.getMonth() + 1) + "/" + two(at.getDate()) + "/" + at.getFullYear() : "";
    return (
      <footer className="ps-foot">
        <span>The Parts Catalog{DATA.version ? ", version " + DATA.version : ""}</span>
        {day && <span>Last changed {day}</span>}
        <span>The design system of <a href={PROMO}>Outpost</a></span>
      </footer>
    );
  }

  function Home() {
    return (
      <div className="ps-page">
        <Frame card={DATA.cover} title="The Parts Catalog's cover" bare />
        <div className="ps-head">
          <span className="ps-eyebrow">Outpost's design system</span>
          <h1 className="ps-title ps-title--said">The Parts Catalog</h1>
          <p className="ps-lead">Every piece of Outpost's page is drawn from these parts. Each card here is the part itself, running, with the notes on how it's drawn and when to use it.</p>
        </div>
        <PC.StatRow label="The catalog in numbers">
          <PC.Stat value={ORDER.length} label="Cards" />
          <PC.Stat value={GROUPS.length} label="Groups" />
          <PC.Stat value={DATA.icons} label="Icons" />
          <PC.Stat value={PC.PALETTES.length} label="Palettes" />
          <PC.Stat value={PC.THEME_PACKS.length} label="Theme packs" />
        </PC.StatRow>
        <h2 className="ps-h2">{DATA.idea.title}</h2>
        <Html className="pc-prose ps-text" html={DATA.idea.html} />
        <h2 className="ps-h2">The groups</h2>
        <div className="ps-tiles">
          {GROUPS.map((g, i) => (
            <a key={g.id} className="ps-tile" href={"#/g/" + g.id}>
              <span>Group {two(i + 1)} · {g.cards.length} cards</span>
              <b>{g.name}</b>
              <span>{g.cards.map((n) => CARDS[n].title).join(" · ")}</span>
            </a>
          ))}
        </div>
        <Foot />
      </div>
    );
  }

  function Guidelines() {
    return (
      <div className="ps-page">
        <div className="ps-head">
          <span className="ps-eyebrow">How the system is used</span>
          <h1 className="ps-title">Guidelines</h1>
          <p className="ps-lead">The rules every part follows: words, colour, type, space, states and motion.</p>
        </div>
        <nav className="ps-jump" aria-label="On this page">
          {DATA.guide.map((s) => <a key={s.id} href={"#/guidelines/" + s.id}>{s.title}</a>)}
        </nav>
        {DATA.guide.map((s) => (
          <section key={s.id} className="ps-card" id={"at-" + s.id}>
            <header className="ps-card__head"><h2>{s.title}</h2></header>
            <Html className="pc-prose ps-text" html={s.html} />
          </section>
        ))}
        <Foot />
      </div>
    );
  }

  // A token's value as the page has it now, under the palette that's on, on one side (light or dark).
  function Swatch({ name, side, fallback }) {
    const el = useRef(null);
    const { palette } = useLook();
    const [value, setValue] = useState(fallback);
    useLayoutEffect(() => { const v = getComputedStyle(el.current).getPropertyValue("--" + name).trim(); if (v) setValue(v); }, [palette, name]);
    return (
      <span className="ps-sw" data-theme={side} ref={el}>
        <i><b style={{ background: "var(--" + name + ")" }} /></i>
        <span className="ps-val">{value}</span>
      </span>
    );
  }
  const sided = (v, side) => (v && typeof v === "object" ? v[side] : v);

  function TokenTable({ id, title, note, heads, rows }) {
    return (
      <section className="ps-card" id={"at-" + id}>
        <header className="ps-card__head"><h2>{title}</h2></header>
        {note && <p className="ps-card__lead">{note}</p>}
        <div className="ps-tokens">
          <table>
            <thead><tr>{heads.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
            <tbody>{rows.map((cells, i) => <tr key={i}>{cells.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </section>
    );
  }

  function Tokens() {
    const T = DATA.tokens, { theme } = useLook();
    const v = (t) => <span className="ps-val">{sided(t.value, theme)}</span>;
    const name = (t) => <code>--{t.name}</code>;
    const plain = (key, title, demo) => T[key] && (
      <TokenTable id={key} title={title} note={T[key].note} heads={["Token", "Value", "", "Use"]}
        rows={T[key].tokens.map((t) => [name(t), v(t), demo ? demo(t) : null, t.usage])} />
    );
    const sections = [["color", "Colour"], ["type", "Type"], ["spacing", "Spacing"], ["radius", "Corners"], ["stroke", "Strokes"], ["shadow", "Shadows"], ["duration", "Durations"], ["easing", "Easing"]].filter(([k]) => T[k]);
    return (
      <div className="ps-page">
        <div className="ps-head">
          <span className="ps-eyebrow">What every part is drawn with</span>
          <h1 className="ps-title">Tokens</h1>
          <p className="ps-lead">Every colour, size and time in a part comes from one of these. Colours are shown as the palette you've picked has them, light and dark.</p>
        </div>
        <nav className="ps-jump" aria-label="On this page">
          {sections.map(([k, t]) => <a key={k} href={"#/tokens/" + k}>{t}</a>)}
        </nav>
        {T.color && <TokenTable id="color" title="Colour" heads={["Token", "Light", "Dark", "Use"]}
          rows={T.color.tokens.map((t) => [name(t), <Swatch name={t.name} side="light" fallback={sided(t.value, "light")} />, <Swatch name={t.name} side="dark" fallback={sided(t.value, "dark")} />, t.usage])} />}
        {T.type && <TokenTable id="type" title="Type" heads={["Style", "Set in", "Sample", "Use"]}
          rows={T.type.groups.flatMap((g) => g.styles.map((s) => [
            <code>{s.name}</code>,
            <span className="ps-val">{g.name} {s.fontWeight} {s.fontSize}/{s.lineHeight}</span>,
            <div className="ps-sample" style={{ fontFamily: T.type.families[g.family], fontSize: s.fontSize, lineHeight: s.lineHeight, fontWeight: s.fontWeight, letterSpacing: s.letterSpacing, textTransform: s.textTransform }}>{s.sample || "The quick brown fox"}</div>,
            s.usage,
          ]))} />}
        {plain("spacing", "Spacing", (t) => <span className="ps-demo" style={{ width: t.value, height: 12 }} />)}
        {plain("radius", "Corners", (t) => <span className="ps-demo ps-demo--box" style={{ borderRadius: "var(--" + t.name + ")" }} />)}
        {plain("stroke", "Strokes", (t) => <span className="ps-demo" style={{ width: 56, height: t.value, marginTop: 8 }} />)}
        {plain("shadow", "Shadows", (t) => <span className="ps-demo ps-demo--lift" style={{ boxShadow: "var(--" + t.name + ")" }} />)}
        {plain("duration", "Durations")}
        {plain("easing", "Easing")}
        <Foot />
      </div>
    );
  }

  function Group({ id }) {
    const g = GROUPS.find((x) => x.id === id), i = GROUPS.indexOf(g);
    const prev = GROUPS[i - 1], next = GROUPS[i + 1];
    return (
      <div className="ps-page">
        <div className="ps-head">
          <span className="ps-eyebrow">Group {two(i + 1)} of {GROUPS.length} · {g.cards.length} cards</span>
          <h1 className="ps-title">{g.name}</h1>
        </div>
        <nav className="ps-jump" aria-label="Cards in this group">
          {g.cards.map((n) => <a key={n} href={"#/g/" + g.id + "/" + n}>{CARDS[n].title}</a>)}
        </nav>
        {g.cards.map((n) => <Card key={n} name={n} />)}
        <nav className="ps-pager" aria-label="Other groups">
          <span>{prev && <a href={"#/g/" + prev.id}>← {prev.name}</a>}</span>
          <span>{next && <a href={"#/g/" + next.id}>{next.name} →</a>}</span>
        </nav>
        <Foot />
      </div>
    );
  }

  function Alone({ name }) {
    const g = groupOf(name), i = ORDER.indexOf(name);
    const prev = ORDER[i - 1], next = ORDER[i + 1];
    return (
      <div className="ps-page">
        <PC.Breadcrumb items={[
          { label: "The Parts Catalog", href: "#/" },
          { label: g.name, href: "#/g/" + g.id + "/" + name },
          { label: CARDS[name].title },
        ]} />
        <Card name={name} alone />
        <nav className="ps-pager" aria-label="Other cards">
          <span>{prev && <a href={"#/c/" + prev}>← {CARDS[prev].title}</a>}</span>
          <span>{next && <a href={"#/c/" + next}>{CARDS[next].title} →</a>}</span>
        </nav>
        <Foot />
      </div>
    );
  }

  // What a search reads: a card's names first (those matches come first), then everything its notes say.
  let sought = null;
  const searchable = () => sought || (sought = ORDER.map((n) => {
    const c = CARDS[n], names = (n + " " + c.title + " " + groupOf(n).name).toLowerCase();
    return { n, names, all: names + " " + (c.sub + " " + c.leadText + " " + c.notes.replace(/<[^>]+>/g, " ")).toLowerCase() };
  }));
  function Results({ query, onPick }) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = searchable().filter((c) => words.every((w) => c.all.includes(w)));
    const named = (c) => words.every((w) => c.names.includes(w));
    const found = [...hits.filter(named), ...hits.filter((c) => !named(c))].map((c) => c.n);
    return (
      <div className="ps-page">
        <div className="ps-head">
          <span className="ps-eyebrow">{found.length === 1 ? "1 card" : found.length + " cards"}</span>
          <h1 className="ps-title">Cards matching “{query}”</h1>
        </div>
        {found.length
          ? <ul className="ps-results">
              {found.map((n) => (
                <li key={n}><a href={"#/c/" + n} onClick={onPick}>
                  <b>{CARDS[n].title}</b><span>{CARDS[n].leadText || CARDS[n].sub}</span><small>{groupOf(n).name}</small>
                </a></li>
              ))}
            </ul>
          : <PC.EmptyState title="No card by that name" quiet>Try a part's name (Button, Dialog), a group (Crew) or what it's for (approve, upload).</PC.EmptyState>}
      </div>
    );
  }

  function Site() {
    const route = useRoute(), { theme, palette } = useLook();
    const [query, setQuery] = useState("");
    const [menu, setMenu] = useState(false);
    const find = useRef(null);
    const searching = query.trim().length > 0;

    // A new place starts at its top, or at the part of it the address names, and ends a search.
    useEffect(() => {
      setMenu(false);
      setQuery("");
      const el = route.at && document.getElementById("at-" + route.at);
      if (el) el.scrollIntoView(); else scrollTo(0, 0);
      const g = route.page === "group" ? GROUPS.find((x) => x.id === route.id).name : route.page === "card" ? CARDS[route.id].title : route.page === "guidelines" ? "Guidelines" : route.page === "tokens" ? "Tokens" : "";
      document.title = (g ? g + " · " : "") + "The Parts Catalog";
    }, [route.page, route.id, route.at]);
    useEffect(() => { if (searching) scrollTo(0, 0); }, [searching]);

    // / goes to the search box; Escape in it clears it.
    useEffect(() => {
      const key = (e) => {
        const t = e.target, typing = t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
        if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); setMenu(true); requestAnimationFrame(() => find.current && find.current.focus()); }
      };
      addEventListener("keydown", key);
      return () => removeEventListener("keydown", key);
    }, []);

    const here = (page, id) => (!searching && route.page === page && (id === undefined || route.id === id) ? "page" : undefined);
    const to = (hash) => () => { setQuery(""); go(hash); };
    const current = route.page === "card" ? groupOf(route.id).id : route.page === "group" ? route.id : "";
    return (
      <>
        <div className="ps-top">
          <PC.TopBar place="Parts Catalog" logoSrc={DATA.marks[theme]} tools={<>
            <a className="pc-btn pc-btn--quiet pc-btn--small ps-out" href={TOUR}>Tour</a>
            <a className="pc-btn pc-btn--quiet pc-btn--small ps-out" href={PROMO}>Promo</a>
            <PC.Select aria-label="Palette" title="Palette: every card wears the one you pick" value={palette} onChange={(e) => setLook({ palette: e.target.value })}>
              {PC.PALETTES.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </PC.Select>
            <PC.IconButton icon={theme === "dark" ? "sun" : "moon"} label={theme === "dark" ? "Switch to light" : "Switch to dark"} onClick={() => setLook({ theme: theme === "dark" ? "light" : "dark" })} />
            <PC.IconButton className="ps-menu" icon="list" label={menu ? "Close the menu" : "Open the menu"} aria-expanded={menu} onClick={() => setMenu(!menu)} />
          </>} />
        </div>
        <div className="ps-body">
          <nav className="ps-side" data-open={menu || undefined} aria-label="The catalog">
            <div className="ps-find">
              <PC.Input ref={find} type="search" placeholder="Find a card" aria-label="Find a card" value={query}
                onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") { setQuery(""); e.currentTarget.blur(); } }} />
              {!query && <PC.Kbd>/</PC.Kbd>}
            </div>
            <PC.NavList label="About the catalog">
              <PC.NavItem icon="book" current={here("home")} onClick={to("/")}>Overview</PC.NavItem>
              <PC.NavItem icon="checklist" current={here("guidelines")} onClick={to("/guidelines")}>Guidelines</PC.NavItem>
              <PC.NavItem icon="layers" current={here("tokens")} onClick={to("/tokens")}>Tokens</PC.NavItem>
            </PC.NavList>
            <PC.NavSection label="Groups" />
            <PC.NavList label="Groups">
              {GROUPS.map((g) => (
                <PC.NavItem key={g.id} current={!searching && current === g.id ? "page" : undefined} count={g.cards.length} onClick={to("/g/" + g.id)}>{g.name}</PC.NavItem>
              ))}
            </PC.NavList>
            <div className="ps-side__foot">{DATA.version ? "Version " + DATA.version : ""}</div>
          </nav>
          <main>
            {searching ? <Results query={query.trim()} onPick={() => setQuery("")} />
              : route.page === "group" ? <Group key={route.id} id={route.id} />
              : route.page === "card" ? <Alone key={route.id} name={route.id} />
              : route.page === "guidelines" ? <Guidelines />
              : route.page === "tokens" ? <Tokens />
              : <Home />}
          </main>
        </div>
      </>
    );
  }

  ReactDOM.createRoot(document.getElementById("ps-app")).render(<Site />);
})();
