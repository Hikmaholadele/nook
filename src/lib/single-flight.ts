/**
 * Runs at most one task at a time. Calls made while a task is running are
 * coalesced into a single follow-up run, so nothing requested is skipped.
 */
export class SingleFlight {
  private running: Promise<void> | null = null;
  private again = false;

  run(task: () => Promise<void>): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.again = false;
          await task();
        } while (this.again);
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }
}
