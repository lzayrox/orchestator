const promptCache = new Map<string, string>();

export async function loadPrompt(
  name: string,
  vars: Record<string, string> = {},
): Promise<string> {
  let template = promptCache.get(name);
  if (template === undefined) {
    const fileUrl = new URL(`./${name}.md`, import.meta.url);
    template = (await Bun.file(fileUrl).text()).trim();
    promptCache.set(name, template);
  }

  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => vars[key] ?? "");
}
