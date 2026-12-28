// What every Kubernetes command shares: credentials for the project and
// location, reading a cluster, the confirmation prompts, and error wording
// that names the project and location the command used.
import {
  resolveStoredTirCredentials,
  type ResolvedTirCredentials
} from '../../config/index.js';
import {
  confirmByTypingUnlessForced,
  confirmUnlessForced
} from '../../core/confirm.js';
import { explainKubernetesError } from './checks.js';
import type { TirKubernetesClient } from './client.js';
import type {
  TirKubernetesApiCluster,
  TirKubernetesContextOptions,
  TirKubernetesRuntime
} from './types.js';

export class TirKubernetesServiceBase {
  private location: string | null | undefined;
  private projectId: string | undefined;

  constructor(protected readonly runtime: TirKubernetesRuntime) {}

  protected async client(
    options: TirKubernetesContextOptions
  ): Promise<TirKubernetesClient> {
    const credentials = await this.credentials(options);
    return this.runtime.createTirKubernetesClient(credentials);
  }

  protected async credentials(
    options: TirKubernetesContextOptions
  ): Promise<ResolvedTirCredentials> {
    const credentials = await resolveStoredTirCredentials(
      this.runtime.store,
      options,
      'project'
    );
    // Error texts name the project and location the command actually used.
    this.projectId = credentials.project_id;
    this.location = credentials.location ?? null;
    return credentials;
  }

  protected async readCluster(
    client: TirKubernetesClient,
    id: number
  ): Promise<TirKubernetesApiCluster> {
    try {
      return await client.getCluster(id);
    } catch (error: unknown) {
      throw this.explain(error, { clusterId: id, command: 'get' });
    }
  }

  protected async confirm(
    force: boolean | undefined,
    question: string
  ): Promise<boolean> {
    return await confirmUnlessForced(
      {
        confirm: (message) => this.runtime.confirm(message),
        isInteractive: this.runtime.isInteractive
      },
      force,
      question
    );
  }

  // The console's rule for deletes: type the name to confirm.
  protected async confirmTyped(
    force: boolean | undefined,
    question: string,
    label: string,
    expected: string
  ): Promise<boolean> {
    return await confirmByTypingUnlessForced(
      {
        isInteractive: this.runtime.isInteractive,
        prompt: (message) => this.runtime.prompt(message)
      },
      force,
      question,
      label,
      expected
    );
  }

  protected explain(
    error: unknown,
    context: Parameters<typeof explainKubernetesError>[1]
  ): unknown {
    return explainKubernetesError(error, {
      ...(this.location === undefined ? {} : { location: this.location }),
      ...(this.projectId === undefined ? {} : { projectId: this.projectId }),
      ...context
    });
  }
}
