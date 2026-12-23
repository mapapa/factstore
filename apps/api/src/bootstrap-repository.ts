import type {
  BootstrapEvent,
  BootstrapProgressRepository,
  BootstrapRun,
} from './bootstrap-progress.js';
import type { KnowledgeRepository } from './knowledge.js';

export class ArcadeBootstrapProgressRepository implements BootstrapProgressRepository {
  constructor(private readonly repo: KnowledgeRepository) {}
  async createRun(run: BootstrapRun) {
    await this.repo.saveBootstrapRun(run);
  }
  async updateRun(run: BootstrapRun) {
    await this.repo.updateBootstrapRun(run);
  }
  async addEvent(event: BootstrapEvent) {
    await this.repo.saveBootstrapEvent(event);
  }
  async run(id: string) {
    return this.repo.bootstrapRun(id);
  }
  async events(id: string) {
    return this.repo.bootstrapEvents(id);
  }
}
