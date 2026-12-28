// The attach and detach commands of a container. Each reads the container,
// then hands the pre-read to attach.ts, ip.ts, storage.ts, startup-script.ts
// or alert.ts.
import { confirmUnlessForced } from '../../core/confirm.js';
import { alertAttach, alertDetach, alertList } from './alert.js';
import {
  securityGroupAttach,
  securityGroupDetach,
  securityGroupList,
  sshKeyAttach,
  sshKeyDetach,
  type AttachContext
} from './attach.js';
import {
  publicIpDetach,
  reservedIpAttach,
  reservedIpDetach,
  vpcIpAttach,
  vpcIpDetach
} from './ip.js';
import { containerPollIntervalMs, readContainer } from './service.js';
import { startupScriptAttach, startupScriptDetach } from './startup-script.js';
import {
  datasetAttach,
  datasetDetach,
  datasetList,
  pfsAttach,
  pfsDetach,
  pfsList,
  sfsAttach,
  sfsDetach,
  sfsList
} from './storage.js';
import type {
  TirContainerAlertAttachResult,
  TirContainerAlertIdsOptions,
  TirContainerAlertListResult,
  TirContainerContextOptions,
  TirContainerDatasetAttachResult,
  TirContainerDatasetIdsOptions,
  TirContainerDatasetListResult,
  TirContainerPfsAttachResult,
  TirContainerPfsIdsOptions,
  TirContainerPfsListResult,
  TirContainerPublicIpDetachOptions,
  TirContainerPublicIpDetachResult,
  TirContainerReservedIpAttachResult,
  TirContainerReservedIpIdsOptions,
  TirContainerRuntime,
  TirContainerSecurityGroupAttachResult,
  TirContainerSecurityGroupIdsOptions,
  TirContainerSecurityGroupListResult,
  TirContainerSfsAttachResult,
  TirContainerSfsIdsOptions,
  TirContainerSfsListResult,
  TirContainerSshKeyAttachResult,
  TirContainerSshKeyOptions,
  TirContainerStartupScriptAttachResult,
  TirContainerStartupScriptIdsOptions,
  TirContainerVpcIpAttachOptions,
  TirContainerVpcIpAttachResult,
  TirContainerVpcIpDetachOptions
} from './types.js';

export class TirContainerAttachService {
  // The runtime itself, so isInteractive is read when a command runs.
  constructor(private readonly runtime: TirContainerRuntime) {}

  async sshKeyAttach(
    containerId: string,
    options: TirContainerSshKeyOptions
  ): Promise<TirContainerSshKeyAttachResult> {
    return await sshKeyAttach(
      () => this.writeContext(containerId, options),
      options
    );
  }

  async sshKeyDetach(
    containerId: string,
    options: TirContainerSshKeyOptions
  ): Promise<TirContainerSshKeyAttachResult> {
    return await sshKeyDetach(
      () => this.writeContext(containerId, options),
      options
    );
  }

  async securityGroupList(
    containerId: string,
    options: TirContainerContextOptions
  ): Promise<TirContainerSecurityGroupListResult> {
    return await securityGroupList(
      await readContainer(this.runtime, containerId, options)
    );
  }

  async securityGroupAttach(
    containerId: string,
    options: TirContainerSecurityGroupIdsOptions
  ): Promise<TirContainerSecurityGroupAttachResult> {
    return await securityGroupAttach(
      () => this.writeContext(containerId, options),
      options
    );
  }

  async securityGroupDetach(
    containerId: string,
    options: TirContainerSecurityGroupIdsOptions
  ): Promise<TirContainerSecurityGroupAttachResult> {
    return await securityGroupDetach(
      () => this.writeContext(containerId, options),
      options
    );
  }

  async reservedIpAttach(
    containerId: string,
    options: TirContainerReservedIpIdsOptions
  ): Promise<TirContainerReservedIpAttachResult> {
    return await reservedIpAttach(
      () => this.writeContext(containerId, options),
      options
    );
  }

  async reservedIpDetach(
    containerId: string,
    options: TirContainerReservedIpIdsOptions
  ): Promise<TirContainerReservedIpAttachResult> {
    return await reservedIpDetach(
      () => this.writeContext(containerId, options),
      options
    );
  }

  async publicIpDetach(
    containerId: string,
    options: TirContainerPublicIpDetachOptions
  ): Promise<TirContainerPublicIpDetachResult> {
    return await publicIpDetach(
      await this.writeContext(containerId, options),
      options
    );
  }

  async datasetList(
    containerId: string,
    options: TirContainerContextOptions
  ): Promise<TirContainerDatasetListResult> {
    return await datasetList(
      await readContainer(this.runtime, containerId, options)
    );
  }

  async datasetAttach(
    containerId: string,
    options: TirContainerDatasetIdsOptions
  ): Promise<TirContainerDatasetAttachResult> {
    return await datasetAttach(
      () => this.writeContext(containerId, options),
      options
    );
  }

  async datasetDetach(
    containerId: string,
    options: TirContainerDatasetIdsOptions
  ): Promise<TirContainerDatasetAttachResult> {
    return await datasetDetach(
      () => this.writeContext(containerId, options),
      options
    );
  }

  async sfsList(
    containerId: string,
    options: TirContainerContextOptions
  ): Promise<TirContainerSfsListResult> {
    return await sfsList(
      await readContainer(this.runtime, containerId, options)
    );
  }

  async sfsAttach(
    containerId: string,
    options: TirContainerSfsIdsOptions
  ): Promise<TirContainerSfsAttachResult> {
    return await sfsAttach(
      () => this.writeContext(containerId, options),
      options
    );
  }

  async sfsDetach(
    containerId: string,
    options: TirContainerSfsIdsOptions
  ): Promise<TirContainerSfsAttachResult> {
    return await sfsDetach(
      () => this.writeContext(containerId, options),
      options
    );
  }

  async pfsList(
    containerId: string,
    options: TirContainerContextOptions
  ): Promise<TirContainerPfsListResult> {
    return await pfsList(
      await readContainer(this.runtime, containerId, options)
    );
  }

  async pfsAttach(
    containerId: string,
    options: TirContainerPfsIdsOptions
  ): Promise<TirContainerPfsAttachResult> {
    return await pfsAttach(
      () => this.writeContext(containerId, options),
      options
    );
  }

  async pfsDetach(
    containerId: string,
    options: TirContainerPfsIdsOptions
  ): Promise<TirContainerPfsAttachResult> {
    return await pfsDetach(
      () => this.writeContext(containerId, options),
      options
    );
  }

  async vpcIpAttach(
    containerId: string,
    options: TirContainerVpcIpAttachOptions
  ): Promise<TirContainerVpcIpAttachResult> {
    return await vpcIpAttach(
      () => this.writeContext(containerId, options),
      options,
      containerPollIntervalMs(this.runtime)
    );
  }

  async vpcIpDetach(
    containerId: string,
    options: TirContainerVpcIpDetachOptions
  ): Promise<TirContainerVpcIpAttachResult> {
    return await vpcIpDetach(
      () => this.writeContext(containerId, options),
      options
    );
  }

  async startupScriptAttach(
    containerId: string,
    options: TirContainerStartupScriptIdsOptions
  ): Promise<TirContainerStartupScriptAttachResult> {
    return await startupScriptAttach(
      () => this.writeContext(containerId, options),
      options
    );
  }

  async startupScriptDetach(
    containerId: string,
    options: TirContainerStartupScriptIdsOptions
  ): Promise<TirContainerStartupScriptAttachResult> {
    return await startupScriptDetach(
      () => this.writeContext(containerId, options),
      options
    );
  }

  async alertList(
    containerId: string,
    options: TirContainerContextOptions
  ): Promise<TirContainerAlertListResult> {
    return await alertList(
      await readContainer(this.runtime, containerId, options)
    );
  }

  async alertAttach(
    containerId: string,
    options: TirContainerAlertIdsOptions
  ): Promise<TirContainerAlertAttachResult> {
    return await alertAttach(
      () => this.writeContext(containerId, options),
      options
    );
  }

  async alertDetach(
    containerId: string,
    options: TirContainerAlertIdsOptions
  ): Promise<TirContainerAlertAttachResult> {
    return await alertDetach(
      () => this.writeContext(containerId, options),
      options
    );
  }

  // The pre-read for a write, plus what the attach functions need.
  private async writeContext(
    containerId: string,
    options: TirContainerContextOptions
  ): Promise<AttachContext> {
    const context = await readContainer(this.runtime, containerId, options, {
      write: true
    });
    return {
      ...context,
      confirm: (force, question) => this.confirm(force, question),
      runtime: this.runtime
    };
  }

  private async confirm(
    force: boolean | undefined,
    question: string
  ): Promise<boolean> {
    return await confirmUnlessForced(this.runtime, force, question);
  }
}
