const feedInput = document.getElementById("feedUrl");
const loadBtn = document.getElementById("loadBtn");
const statusEl = document.getElementById("status");
const outputEl = document.getElementById("output");

const CORS_PROXY = "https://allorigins.win";

const params = new URLSearchParams(window.location.search);
if (params.has("url")) {
  feedInput.value = params.get("url");
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function stripHtml(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return doc.body.textContent || "";
}

function resolveUrl(relativeOrAbsolute, baseUrl) {
  if (!relativeOrAbsolute || !baseUrl) return relativeOrAbsolute;
  const trimmed = relativeOrAbsolute.trim();
  if (
    trimmed.startsWith("data:") ||
    trimmed.startsWith("mailto:") ||
    trimmed.startsWith("tel:") ||
    trimmed.startsWith("#")
  ) {
    return trimmed;
  }
  try {
    return new URL(trimmed, baseUrl).href;
  } catch {
    return trimmed;
  }
}

function resolveSrcset(srcset, baseUrl) {
  if (!srcset || !baseUrl) return srcset;
  return srcset
    .split(",")
    .map((part) => {
      const tokens = part.trim().split(/\s+/);
      if (tokens[0]) {
        tokens[0] = resolveUrl(tokens[0], baseUrl);
      }
      return tokens.join(" ");
    })
    .join(", ");
}

function sanitizeAndResolveHtml(html, baseUrl) {
  const doc = new DOMParser().parseFromString(html, "text/html");

  const blockedTags = ["script", "style", "iframe", "object", "embed", "form"];
  blockedTags.forEach((tag) => {
    doc.querySelectorAll(tag).forEach((el) => el.remove());
  });

  doc.querySelectorAll("*").forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim().toLowerCase();
      if (
        name.startsWith("on") ||
        ((name === "href" || name === "src") && val.startsWith("javascript:"))
      ) {
        el.removeAttribute(attr.name);
      }
    }

    if (el.hasAttribute("href")) {
      el.setAttribute("href", resolveUrl(el.getAttribute("href"), baseUrl));
    }
    if (el.hasAttribute("src")) {
      el.setAttribute("src", resolveUrl(el.getAttribute("src"), baseUrl));
    }
    if (el.hasAttribute("poster")) {
      el.setAttribute("poster", resolveUrl(el.getAttribute("poster"), baseUrl));
    }
    if (el.hasAttribute("srcset")) {
      el.setAttribute("srcset", resolveSrcset(el.getAttribute("srcset"), baseUrl));
    }

    if (el.tagName === "A") {
      el.setAttribute("target", "_blank");
      el.setAttribute("rel", "noopener noreferrer");
    }
    if (el.tagName === "IMG") {
      el.setAttribute("loading", "lazy");
    }
  });

  return doc.body.innerHTML;
}

function getFullContent(entry) {
  const encoded = entry.getElementsByTagNameNS("*", "encoded")[0]?.textContent;
  if (encoded && encoded.trim()) return encoded;

  return (
    entry.querySelector("content")?.textContent ||
    entry.querySelector("description")?.textContent ||
    entry.querySelector("summary")?.textContent ||
    ""
  );
}

function formatDate(dateString) {
  if (!dateString) return "";
  const date = new Date(dateString);
  return isNaN(date)
    ? dateString
    : date.toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit"
      });
}

async function loadFeed() {
  const feedUrl = feedInput.value.trim();
  if (!feedUrl) return;

  statusEl.textContent = "Loading feed...";
  statusEl.className = "status";
  outputEl.innerHTML = "";

  try {
    let response;
    try {
      response = await fetch(feedUrl);
      if (!response.ok) throw new Error("Direct fetch failed");
    } catch {
      response = await fetch(CORS_PROXY + encodeURIComponent(feedUrl));
    }

    if (!response.ok) {
      throw new Error(`HTTP error ${response.status}`);
    }

    const xmlText = await response.text();
    const xml = new DOMParser().parseFromString(xmlText, "application/xml");

    if (xml.querySelector("parsererror")) {
      throw new Error("Invalid XML or unsupported feed format.");
    }

    renderFeed(xml, feedUrl);
    statusEl.textContent = "";
  } catch (err) {
    statusEl.textContent = `Error: ${err.message}`;
    statusEl.className = "error";
  }
}

function renderFeed(xml, feedUrl) {
  const isAtom = xml.querySelector("feed") !== null;
  const channelTitle =
    xml.querySelector("channel > title, feed > title")?.textContent || "Untitled Feed";
  const channelDesc =
    xml.querySelector("channel > description, feed > subtitle")?.textContent || "";

  let siteUrl = feedUrl;
  if (isAtom) {
    const siteLink =
      xml.querySelector('feed > link[rel="alternate"]') || xml.querySelector("feed > link");
    if (siteLink?.getAttribute("href")) {
      siteUrl = resolveUrl(siteLink.getAttribute("href"), feedUrl);
    }
  } else {
    const channelLink = xml.querySelector("channel > link")?.textContent?.trim();
    if (channelLink) {
      siteUrl = resolveUrl(channelLink, feedUrl);
    }
  }

  let html = `
    <div class="feed-header-bar">
      <div class="feed-meta">
        <h2>${escapeHtml(channelTitle)}</h2>
        ${channelDesc ? `<p>${escapeHtml(stripHtml(channelDesc))}</p>` : ""}
      </div>
      <div class="bulk-actions">
        <button type="button" class="secondary" id="expandAllBtn">Expand All</button>
        <button type="button" class="secondary" id="collapseAllBtn">Collapse All</button>
      </div>
    </div>
  `;

  const entries = isAtom
    ? Array.from(xml.querySelectorAll("entry"))
    : Array.from(xml.querySelectorAll("item"));

  if (entries.length === 0) {
    outputEl.innerHTML = html + `<p class="status">No items found in this feed.</p>`;
    return;
  }

  entries.forEach((entry, index) => {
    const title = entry.querySelector("title")?.textContent || "Untitled";

    let rawLink = "";
    if (isAtom) {
      const linkEl =
        entry.querySelector('link[rel="alternate"]') || entry.querySelector("link");
      rawLink = linkEl?.getAttribute("href") || "";
    } else {
      rawLink = entry.querySelector("link")?.textContent?.trim() || "";
    }

    const itemLink = rawLink ? resolveUrl(rawLink, siteUrl) : "#";
    const itemBaseUrl = rawLink ? itemLink : siteUrl;

    const pubDate = entry.querySelector("pubDate, published, updated")?.textContent || "";
    const rawHtml = getFullContent(entry);
    const safeHtml = sanitizeAndResolveHtml(rawHtml, itemBaseUrl);

    const mediaEl =
      entry.querySelector('enclosure[type^="image/"]') ||
      entry.getElementsByTagNameNS("*", "content")[0];
    const rawMediaUrl = mediaEl?.getAttribute("url");
    const resolvedMediaUrl = rawMediaUrl ? resolveUrl(rawMediaUrl, itemBaseUrl) : "";
    const mediaTag =
      resolvedMediaUrl && !safeHtml.includes(resolvedMediaUrl)
        ? `<img src="${escapeHtml(resolvedMediaUrl)}" alt="" loading="lazy" />`
        : "";

    const isOpen = index < 3 ? " open" : "";

    html += `
      <details class="item"${isOpen}>
        <summary>
          <div class="summary-header">
            <div class="item-title">
              <a href="${escapeHtml(itemLink)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">${escapeHtml(title)}</a>
            </div>
            ${pubDate ? `<div class="item-date">${escapeHtml(formatDate(pubDate))}</div>` : ""}
          </div>
        </summary>
        <div class="item-body">
          ${mediaTag}
          ${safeHtml ? `<div class="item-content">${safeHtml}</div>` : "<p><em>No content body available.</em></p>"}
        </div>
      </details>
    `;
  });

  outputEl.innerHTML = html;

  document.getElementById("expandAllBtn")?.addEventListener("click", () => {
    outputEl.querySelectorAll("details.item").forEach((el) => (el.open = true));
  });

  document.getElementById("collapseAllBtn")?.addEventListener("click", () => {
    outputEl.querySelectorAll("details.item").forEach((el) => (el.open = false));
  });
}

loadBtn.addEventListener("click", loadFeed);
feedInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") loadFeed();
});

loadFeed();
