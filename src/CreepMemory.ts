declare global {
  interface Creep {
    LifetimeIdle: number;
    LifetimeStuck: number;
    IntendedToMove: boolean;
  }
}

Object.defineProperties(Creep.prototype, {
  LifetimeIdle: {
    configurable: true,
    get(this: Creep): number {
      return (this.memory.lifetimeIdle ??= 0);
    },
  },
  LifetimeStuck: {
    configurable: true,
    get(this: Creep): number {
      return (this.memory.lifetimeStuck ??= 0);
    },
  },
  IntendedToMove: {
    configurable: true,
    get(this: Creep): boolean {
      return (this.memory.intendedToMove ??= false);
    },
    set(this: Creep, value: boolean) {
      this.memory.intendedToMove = value;
    },
  },
});

export {};
