export class RingBuffer<T> {
  private readonly items: (T | undefined)[];
  private readonly maxCapacity: number;
  private head = 0;
  private count = 0;

  public constructor(capacity: number) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new RangeError(`RingBuffer capacity must be a positive integer, received: ${capacity}`);
    }
    this.maxCapacity = capacity;
    this.items = new Array<T | undefined>(capacity);
  }

  public get capacity(): number {
    return this.maxCapacity;
  }

  public get size(): number {
    return this.count;
  }

  public push(item: T): void {
    const writeIndex = (this.head + this.count) % this.maxCapacity;
    this.items[writeIndex] = item;
    if (this.count < this.maxCapacity) {
      this.count += 1;
    } else {
      this.head = (this.head + 1) % this.maxCapacity;
    }
  }

  public toArray(): T[] {
    const result: T[] = [];
    for (let i = 0; i < this.count; i += 1) {
      const index = (this.head + i) % this.maxCapacity;
      const value = this.items[index];
      if (value !== undefined) {
        result.push(value);
      }
    }
    return result;
  }

  public latest(limit: number): T[] {
    if (!Number.isInteger(limit) || limit <= 0) {
      return [];
    }
    const entries = this.toArray();
    if (limit >= entries.length) {
      return entries;
    }
    return entries.slice(entries.length - limit);
  }

  public clear(): void {
    this.items.fill(undefined);
    this.head = 0;
    this.count = 0;
  }
}
