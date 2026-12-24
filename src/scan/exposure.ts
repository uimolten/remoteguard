import { lex } from "../luau/lex.js";
import type { Finding, Severity } from "../types.js";
import { classOf, clientOnly, clientReadable, isLibrary, clip, finish, lineAtIndex, lineText, serviceOf, type ScanResult, type ScriptInput } from "./scripts.js";

const SECRET_PATTERNS: [RegExp, string][] = [
  [/https?:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]{20,}/g, "Discord webhook URL"],
  [/https?:\/\/hooks\.slack\.com\/services\/[\w/]{20,}/g, "Slack webhook URL"],
  [/\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}/g, "API secret key (sk-...)"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "AWS access key id"],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/g, "GitHub token"],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, "Slack token"],
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, "Google API key"],
  [/\b[MN][A-Za-z\d]{23,25}\.[\w-]{6}\.[\w-]{27,38}\b/g, "Discord bot token"],
];

/** Server-only APIs: a client-visible ModuleScript that uses these is server logic in the wrong place. */
const SERVER_ONLY = /DataStoreService|MessagingService|MemoryStoreService|ServerScriptService|ServerStorage|:\s*(?:PostAsync|RequestAsync)\s*\(|HttpService\s*:\s*GetAsync|\.ProcessReceipt\b|OnServerEvent|OnServerInvoke|:\s*Kick\s*\(|BanAsync|GetSecret/;

export function scanExposure(scripts: ScriptInput[]): ScanResult {
  const findings: Finding[] = [];
  for (const s of scripts) {
    const src = s.source ?? "";
    const { clean, masked } = lex(src);
    const visible = clientReadable(s);
    const where = visible
      ? `${s.path} is readable by every client (${classOf(s)} in ${serviceOf(s.path)}). Exploiters can dump and decompile it.`
      : `${s.path} is server-only, but the value still sits in your source (shared with collaborators, packages, uploads and backups).`;
    const add = (f: Omit<Finding, "remote" | "file" | "source">) => findings.push({ ...f, remote: s.path, file: s.path, source: "static" });

    for (const [re, label] of SECRET_PATTERNS) {
      for (const m of clean.matchAll(re)) {
        const line = lineAtIndex(src, m.index ?? 0);
        const webhook = /webhook/i.test(label);
        add({
          rule: webhook ? "EXPOSED_WEBHOOK" : "EXPOSED_SECRET",
          severity: visible ? "critical" : "medium",
          title: `Hardcoded ${label}`,
          detail: `${where} ${webhook ? "Anyone with the URL can post to (or delete) the webhook." : "Anyone with the key can use your account or service."}`,
          line,
          evidence: clip(lineText(src, line).replace(/([A-Za-z0-9_-]{6})[A-Za-z0-9_-]{10,}/g, "$1…")),
          fix: "Revoke it now, then store the new one as a Roblox Secret (Game Settings > Security) and read it on the server with HttpService:GetSecret. Never put it in a client-visible script.",
        });
      }
    }
    // generic: key/token/secret/password variables holding long literals
    for (const m of clean.matchAll(/\b([A-Za-z_]*(?:api_?key|apikey|token|secret|password|passwd|auth|bearer|webhook)[A-Za-z_]*)\s*[=:]\s*(["'])([^"'\n]{16,})\2/gi)) {
      // asset ids and names are content, not credentials; a real token has digits in it
      if (/^rbx\w*:\/\//.test(m[3]) || (!/pass/i.test(m[1]) && !/\d/.test(m[3]))) continue;
      if (SECRET_PATTERNS.some(([re]) => new RegExp(re.source).test(m[3]))) continue;
      if (/^(https?:\/\/(?!.*(?:key|token)=))|\s/.test(m[3]) && !/webhook/i.test(m[1])) continue;
      const line = lineAtIndex(src, m.index ?? 0);
      add({
        rule: "EXPOSED_SECRET", severity: visible ? "high" : "low",
        title: `Hardcoded value in \`${m[1]}\``,
        detail: `${where} It looks like a key or token.`,
        line, evidence: clip(lineText(src, line).replace(/(["'])([^"']{4})[^"']+(["'])/, "$1$2…$3")),
        fix: "If it is a real credential, revoke it and use a Roblox Secret (HttpService:GetSecret) on the server.",
      });
    }
    // admin / whitelist UserId lists
    for (const m of masked.matchAll(/\b([A-Za-z_]*(?:admin|owner|mod(?:erator)?s?|staff|dev(?:eloper)?s?|whitelist|allowlist|vip)[A-Za-z_]*)\s*=\s*\{/gi)) {
      const open = (m.index ?? 0) + m[0].length - 1;
      const close = masked.indexOf("}", open);
      const inner = clean.slice(open, close);
      // whole words only: `flyMode` and `MobModule` are not moderator lists
      const words = m[1].match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+/g) ?? [];
      if (!words.some((w) => /^(?:admins?|owners?|mods?|moderators?|staff|devs?|developers?|whitelist(?:ed)?|allowlist|vips?)$/i.test(w))) continue;
      // list entries or [id] = keys, not fields such as `id = 1286467321` (a game pass) or `price = 50000`
      const ids = inner.match(/(?<![=\w]\s*|\d)\b\d{5,}\b/g) ?? [];
      if (ids.length < 1) continue;
      const line = lineAtIndex(src, m.index ?? 0);
      const checksHere = visible && /\.UserId/.test(clean);
      add({
        rule: "EXPOSED_ADMIN_LIST",
        severity: visible ? (checksHere ? "high" : "medium") : "low",
        title: `Admin UserId list \`${m[1]}\` (${ids.length} id${ids.length > 1 ? "s" : ""})${visible ? " in a client-visible script" : ""}`,
        detail: visible
          ? `${where} Exploiters learn who your admins are, and any admin check done on the client can simply be skipped.${checksHere ? " This script also compares against UserId on the client." : ""}`
          : "The list is server-only, which is fine. Make sure every admin action is checked on the server against it.",
        line, evidence: clip(lineText(src, line)),
        fix: visible
          ? "Move the list into a server-only place (ServerScriptService/ServerStorage) and check admin rights on the server when a remote is fired. Prefer group ranks (player:GetRankInGroup) over hardcoded ids."
          : "No change needed if every admin action is checked on the server.",
      });
    }
    // server logic in a client-visible ModuleScript
    if (visible && classOf(s) === "ModuleScript" && !clientOnly(s) && !isLibrary(s.path)) {
      const m = SERVER_ONLY.exec(masked);
      if (m) {
        const line = lineAtIndex(src, m.index);
        const severity: Severity = /OnServerEvent|OnServerInvoke|ProcessReceipt|DataStoreService|GetSecret|PostAsync|RequestAsync/.test(m[0]) ? "medium" : "low";
        add({
          rule: "SERVER_LOGIC_CLIENT_VISIBLE", severity,
          title: `Server logic in a client-visible ModuleScript (\`${m[0].replace(/[:(\s]/g, "")}\`)`,
          detail: `${where} This module uses server-only APIs, so it is server code that every exploiter can read to find weaknesses (validation rules, DataStore keys, admin checks).`,
          line, evidence: clip(lineText(src, line)),
          fix: "Move server-only modules to ServerScriptService or ServerStorage. Keep only code the client really needs in ReplicatedStorage.",
        });
      }
    }
  }
  return finish(findings, scripts.length);
}
