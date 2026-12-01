export async function readAllPages<T>(fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const all: T[] = [];
  const size = 500;
  for (let offset = 0; ; offset += size) {
    const result = await fetchPage(offset, offset + size - 1);
    if (result.error) throw result.error;
    const page = result.data || [];
    all.push(...page);
    if (page.length < size) return all;
  }
}
