/** Insert markup right after the opening <body> tag, or at the start when there is none. Linear time. */
export function insertAfterBodyTag(html: string, markup: string): string {
  const open = html.search(/<body/i);
  const end = open < 0 ? -1 : html.indexOf(">", open);
  return end < 0 ? `${markup}\n${html}` : `${html.slice(0, end + 1)}\n${markup}\n${html.slice(end + 1)}`;
}
