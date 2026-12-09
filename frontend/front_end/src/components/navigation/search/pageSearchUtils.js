const ignoredWords = new Set(["a", "an", "the", "and", "of", "for", "to", "my", "me", "open", "show", "find", "go", "where", "can", "i", "page", "pages"]);

export function normalizeSearchText(value) {
  return String(value || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}

export function createPageIndex(navigation, can = () => false) {
  const pages = new Map();
  const visit = (items, group = "Pages") => {
    for (const item of items) {
      const allowed = (!item.requiredPermissions || item.requiredPermissions.every(can)) && (!item.permission || can(item.permission));
      if (!allowed && item.requireParentPermission) continue;
      if (allowed && typeof item.path === "string" && item.path.startsWith("/") && !item.path.startsWith("//") && !item.path.includes(":")) {
        const path = item.path.replace(/\/+$/, "") || "/";
        if (!pages.has(path)) pages.set(path, { ...item, path, group: item.group || group, keywords: item.keywords || [], description: item.description || `Open ${item.label.toLowerCase()}.` });
      }
      if (item.children) visit(item.children, item.group || item.label || group);
    }
  };
  visit(navigation);
  return [...pages.values()];
}

function editDistance(a, b, maximum) {
  if (Math.abs(a.length - b.length) > maximum) return maximum + 1;
  const rows = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) rows[i][0] = i;
  for (let j = 0; j <= b.length; j++) rows[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
    }
  }
  return rows[a.length][b.length];
}

function tokenScore(term, value, weight) {
  let score = 0;
  for (const word of value.split(" ")) {
    if (!word) continue;
    if (word === term) score = Math.max(score, weight);
    else if (word.startsWith(term)) score = Math.max(score, weight * .84);
    else if (term.length >= 3 && word.includes(term)) score = Math.max(score, weight * .6);
    else if (term.length >= 4) {
      const maximum = term.length >= 7 ? 2 : 1;
      const distance = editDistance(term, word, maximum);
      if (distance <= maximum) score = Math.max(score, weight * (distance === 1 ? .55 : .35));
    }
  }
  return score;
}

export function searchPages(pages, query, section = "all") {
  const normalized = normalizeSearchText(query).slice(0, 160);
  const terms = [...new Set(normalized.split(" ").filter((word) => word && !ignoredWords.has(word)))].slice(0, 8);
  const filtered = pages.filter((page) => section === "all" || page.group === section);
  if (!terms.length) return [...filtered].sort((a, b) => (b.priority || 0) - (a.priority || 0) || a.label.localeCompare(b.label));
  return filtered.map((page) => {
    const title = normalizeSearchText(page.label);
    const aliases = (Array.isArray(page.keywords) ? page.keywords : [page.keywords]).map(normalizeSearchText);
    const keywords = aliases.join(" ");
    const group = normalizeSearchText(page.group);
    const description = normalizeSearchText(page.description);
    let score = title === normalized ? 1200 : aliases.includes(normalized) ? 1100 : title.startsWith(normalized) ? 1000 : title.includes(normalized) ? 920 : 0;
    for (const term of terms) {
      const match = Math.max(tokenScore(term, title, 280), tokenScore(term, keywords, 220), tokenScore(term, group, 100), tokenScore(term, description, 60));
      if (!match) return null;
      score += match;
    }
    return { ...page, searchScore: score + (page.priority || 0) / 10 };
  }).filter(Boolean).sort((a, b) => b.searchScore - a.searchScore || a.label.localeCompare(b.label));
}

export function safeRecentPaths(value, maximum = 6) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((path) => typeof path === "string" && path.startsWith("/") && !path.startsWith("//")))].slice(0, maximum);
}
