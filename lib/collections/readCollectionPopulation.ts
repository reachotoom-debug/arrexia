/** Complete ordered collection reads, including API caps lower than the requested range. */
export async function readCollectionPopulation<T>(
  buildPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown; count: number | null }>,
  pageSize = 500
): Promise<{ data: T[]; error: null }> {
  if (!Number.isInteger(pageSize) || pageSize < 1) throw new Error("Invalid collection page size");
  const data: T[] = [];
  const ids = new Set<string | number>();
  let expected: number | null = null;
  for (;;) {
    const page = await buildPage(data.length, data.length + pageSize - 1);
    if (page.error || !page.data) throw new Error("Incomplete collection population: page failed");
    if (page.count === null || !Number.isSafeInteger(page.count) || page.count < 0) throw new Error("Collection exact count unavailable");
    if (expected !== null && expected !== page.count) throw new Error("Collection population count changed; refresh and retry");
    expected = page.count;
    if (page.data.length === 0 && data.length < expected) throw new Error("Incomplete collection population: empty page before exact count");
    for (const row of page.data) {
      const id = row && typeof row === "object" ? (row as { id?: unknown }).id : undefined;
      if ((typeof id !== "string" && typeof id !== "number") || id === "") throw new Error("Collection row has no stable ID");
      if (ids.has(id)) throw new Error("Collection population contains overlapping IDs; refresh and retry");
      ids.add(id);
      data.push(row);
    }
    if (data.length > expected) throw new Error("Collection population exceeded exact count");
    if (data.length === expected) return { data, error: null };
  }
}
