// High-confidence credential patterns. Match serialized excerpts as well as raw text.
const names = String.raw`(?:api[_-]?key|passw(?:or)?d|private[_-]?key|(?:access[_-]?|refresh[_-]?)?token|(?:client[_-]?)?secret)`;
export const secret = new RegExp([
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/.source,
  /\b[a-z][a-z0-9+.-]{1,30}:\/\/[^\s/@"'<>:]+:[^\s/@"'<>]+@/.source,
  /\b(?:authorization["']?\s*[:=]\s*["']?)?bearer\s+[a-z0-9._~+/-]{6,}/.source,
  /\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]{5,}/.source,
  /\b(?:aab_|sk-(?:proj-|ant-)?|gh[pousr]_|AKIA)[\w-]{16,}/.source,
  String.raw`(?:\b|_)${names}\\?["']?\s*[:=]\s*(?:\\?["'])?(?!process\.env\b|(?:example|placeholder|change_me|undefined)(?=\s|$|["\x27]))[^\s"'$<>\\;,{}]{6,}`
].join("|"),"i");
