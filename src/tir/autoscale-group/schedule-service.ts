// The schedule commands: a scheduled group's rules, each saved with the
// whole list.
import { normalizePositiveId } from '../../core/normalize.js';
import { formatTirCommand } from '../api.js';
import { EDITABLE, NOUN, PRODUCT } from './constants.js';
import {
  assertStatus,
  confirm,
  loadContext,
  loadGroup,
  type GroupContext
} from './context.js';
import { explainError, groupError, read } from './errors.js';
import { rateText, toSchedule } from './mappers.js';
import {
  applyScheduleEdit,
  assertSchedulesSaved,
  findSchedule,
  normalizeScheduleName,
  parseScheduleEdit,
  sameSchedule
} from './schedule.js';
import {
  DEFAULT_HOLD_SECONDS,
  keptScheduleBody,
  nextScheduleName,
  normalizeCron,
  normalizeGroupId,
  parseCount,
  parseHold,
  scheduleBody
} from './settings.js';
import type {
  TirAutoscaleGroupApiItem,
  TirAutoscaleGroupApiScheduleResult,
  TirAutoscaleGroupContextOptions,
  TirAutoscaleGroupForceOptions,
  TirAutoscaleGroupRuntime,
  TirAutoscaleGroupScheduleCreateCommandResult,
  TirAutoscaleGroupScheduleDeleteCommandResult,
  TirAutoscaleGroupScheduleListCommandResult,
  TirAutoscaleGroupScheduleOptions,
  TirAutoscaleGroupScheduleUpdateCommandResult
} from './types.js';

export class TirAutoscaleGroupScheduleService {
  constructor(private readonly runtime: TirAutoscaleGroupRuntime) {}

  async scheduleList(
    groupId: string,
    options: TirAutoscaleGroupContextOptions
  ): Promise<TirAutoscaleGroupScheduleListCommandResult> {
    const id = normalizeGroupId(groupId);
    const { client } = await loadContext(this.runtime, options);
    const rows = await read(() => client.listSchedules(id), { id });
    return {
      action: 'schedule-list',
      autoscale_group_id: id,
      items: rows.map(toSchedule)
    };
  }

  async scheduleCreate(
    groupId: string,
    options: TirAutoscaleGroupScheduleOptions
  ): Promise<TirAutoscaleGroupScheduleCreateCommandResult> {
    const id = normalizeGroupId(groupId);
    const cron = normalizeCron(options.cron ?? '', '--cron');
    const hold =
      options.hold === undefined
        ? DEFAULT_HOLD_SECONDS
        : parseHold(options.hold, '--hold');
    const group = await loadGroup(this.runtime, String(id), options);
    assertStatus(group, EDITABLE, 'edited');
    const schedules = group.raw.scheduled_policies ?? [];
    if (group.raw.scale_mode === 'elastic' && schedules.length === 0) {
      throw groupError(
        'TIR_AUTOSCALE_GROUP_SCHEDULE',
        `${NOUN} ${id} scales on usage, so it takes no schedules.`,
        `Switch it with \`${formatTirCommand(`${PRODUCT} update ${id} --scaling scheduled --schedule "<cron>|<count>[|<hold>]"`)}\`.`
      );
    }
    const max = group.item.capacity.base_max;
    const count = parseCount(options.vms ?? '', '--vms', max);
    const name =
      options.name === undefined
        ? nextScheduleName(schedules)
        : normalizeScheduleName(options.name, schedules, undefined);

    const results = await this.saveSchedules(group, [
      ...schedules.map((schedule) => keptScheduleBody(schedule)),
      scheduleBody({ count, cron, hold }, name, max)
    ]);
    const created = results.at(-1)?.data;
    if (created === null || created === undefined) {
      throw groupError(
        'TIR_AUTOSCALE_GROUP_SCHEDULE_FAILED',
        `${NOUN} ${id} was saved, but the new schedule did not come back.`,
        `Check with \`${formatTirCommand(`${PRODUCT} schedule list ${id}`)}\`.`
      );
    }
    return {
      action: 'schedule-create',
      autoscale_group_id: id,
      items: [toSchedule(created)],
      waited: false,
      warnings: [
        `VMs added by this band or a schedule are billed${rateText(group.raw)}.`
      ]
    };
  }

  async scheduleUpdate(
    groupId: string,
    scheduleId: string,
    options: TirAutoscaleGroupScheduleOptions
  ): Promise<TirAutoscaleGroupScheduleUpdateCommandResult> {
    const id = normalizeGroupId(groupId);
    const policyId = normalizePositiveId(
      scheduleId,
      'Schedule ID',
      '<scheduleId>'
    );
    const edit = parseScheduleEdit(options);
    const group = await loadGroup(this.runtime, String(id), options);
    assertStatus(group, EDITABLE, 'edited');
    const schedules = group.raw.scheduled_policies ?? [];
    const target = findSchedule(id, schedules, policyId);
    const edited = applyScheduleEdit(target, schedules, options, edit);
    const result = {
      action: 'schedule-update' as const,
      autoscale_group_id: id,
      schedule_id: policyId,
      waited: false as const
    };
    if (sameSchedule(edited, target)) {
      return { ...result, changed: false, item: toSchedule(target) };
    }

    const results = await this.saveSchedules(
      group,
      schedules.map((schedule) =>
        keptScheduleBody(schedule.id === policyId ? edited : schedule)
      )
    );
    const saved = results.find((row) => row.data?.id === policyId)?.data;
    return {
      ...result,
      changed: true,
      item: toSchedule(saved ?? edited),
      warnings: [
        `VMs added by this band or a schedule are billed${rateText(group.raw)}.`
      ]
    };
  }

  async scheduleDelete(
    groupId: string,
    scheduleId: string,
    options: TirAutoscaleGroupForceOptions
  ): Promise<TirAutoscaleGroupScheduleDeleteCommandResult> {
    const id = normalizeGroupId(groupId);
    const policyId = normalizePositiveId(
      scheduleId,
      'Schedule ID',
      '<scheduleId>'
    );
    const group = await loadGroup(this.runtime, String(id), options);
    assertStatus(group, EDITABLE, 'edited');
    const schedules = group.raw.scheduled_policies ?? [];
    const target = findSchedule(id, schedules, policyId);
    if (group.raw.scale_mode === 'scheduled' && schedules.length === 1) {
      throw groupError(
        'TIR_AUTOSCALE_GROUP_SCHEDULE',
        `Schedule ${policyId} is the last one, and a scheduled group needs at least one.`,
        `Add another first, or switch the group with \`${formatTirCommand(`${PRODUCT} update ${id} --scaling usage-based`)}\`.`
      );
    }
    const result = {
      action: 'schedule-delete' as const,
      autoscale_group_id: id,
      schedule_id: policyId,
      waited: false as const
    };
    if (
      !(await confirm(
        this.runtime,
        options.force,
        `Delete schedule ${policyId} ("${target.name ?? ''}")? It will no longer change the group's size.`
      ))
    ) {
      return { ...result, cancelled: true };
    }

    await this.saveSchedules(
      group,
      schedules
        .filter((schedule) => schedule.id !== policyId)
        .map((schedule) => keptScheduleBody(schedule))
    );
    return { ...result, cancelled: false };
  }

  // Every schedule write is a save of the whole group's list: only that path
  // re-arms the hold release and recomputes the live band.
  private async saveSchedules(
    group: GroupContext,
    schedules: Record<string, unknown>[]
  ): Promise<TirAutoscaleGroupApiScheduleResult[]> {
    let saved: TirAutoscaleGroupApiItem;
    try {
      saved = await group.client.updateGroup(group.id, {
        scheduled_policies: schedules
      });
    } catch (error: unknown) {
      throw explainError(error, { id: group.id });
    }
    const results = saved.scheduled_policy_results ?? [];
    assertSchedulesSaved(group.id, results);
    return results;
  }
}
