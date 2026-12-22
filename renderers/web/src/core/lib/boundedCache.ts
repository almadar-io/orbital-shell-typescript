/** A map that holds at most `limit` entries: past it, the least recently used entry is dropped. A read or a write makes an entry the most recent. */
export class BoundedCache<K, V> {
    private readonly entries = new Map<K, { readonly value: V }>();

    constructor(readonly limit: number, private readonly onEvict?: (key: K, value: V) => void) {
        if (!Number.isInteger(limit) || limit < 1) throw new Error('BoundedCache: the limit is a positive integer');
    }

    get size(): number {
        return this.entries.size;
    }

    has(key: K): boolean {
        return this.entries.has(key);
    }

    get(key: K): V | undefined {
        const held = this.entries.get(key);
        if (held === undefined) return undefined;
        this.entries.delete(key);
        this.entries.set(key, held);
        return held.value;
    }

    set(key: K, value: V): this {
        this.entries.delete(key);
        this.entries.set(key, { value });
        while (this.entries.size > this.limit) {
            const oldest = this.entries.entries().next();
            if (oldest.done) break;
            const [oldKey, { value: oldValue }] = oldest.value;
            this.entries.delete(oldKey);
            this.onEvict?.(oldKey, oldValue);
        }
        return this;
    }

    delete(key: K): boolean {
        return this.entries.delete(key);
    }

    clear(): void {
        this.entries.clear();
    }

    keys(): IterableIterator<K> {
        return this.entries.keys();
    }
}
