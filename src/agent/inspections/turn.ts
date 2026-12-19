type Read = { value: unknown; reusable: () => boolean };

/** Holds only projected replies for one prompt. A hit must not publish another card. */
export class InspectionTurn {
  private readonly pages = new Map<string, Promise<Read>>();

  clear() {
    this.pages.clear();
  }

  async read(key: string, load: () => Promise<Read>) {
    const previous = this.pages.get(key);
    if (previous) {
      const result = await previous;
      if (this.pages.get(key) === previous && result.reusable())
        return result.value;
    }
    const pending = load();
    if (this.pages.size >= 32) this.pages.clear();
    this.pages.set(key, pending);
    try {
      const result = await pending;
      if (!result.reusable() && this.pages.get(key) === pending) this.clear();
      return result.value;
    } catch (error) {
      if (this.pages.get(key) === pending) this.clear();
      throw error;
    }
  }
}
