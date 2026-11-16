declare global {
  interface Creep {
    EnableSwitchMoveMode: boolean;
    LifetimeIdle: number;
    LifetimeStuck: number;
    IntendedToMove: boolean;
  }
}

Object.defineProperties(Creep.prototype, {
  EnableSwitchMoveMode: {
    configurable: true,
    get(this: Creep): boolean {
      return (this.memory.enableSwitchMoveMode ??= true);
    },
    set(this: Creep, value: boolean) {
      this.memory.enableSwitchMoveMode = value;
    },
  },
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
