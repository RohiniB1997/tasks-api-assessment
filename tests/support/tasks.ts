/**
 * Builders that set up test data through the public API only.
 *
 * Each test creates the tasks it changes, with unique names and external
 * references, so tests never depend on each other, on run order, or on what
 * other tests running at the same time are doing. Seed tasks are only read,
 * or used where a rejected request cannot change them.
 */

import { randomUUID } from 'node:crypto';
import type { Api } from './api';
import { expectData, type Connection, type TaskDto } from './assertions';
import { A_ADMIN, A_USER1, PAGE_SIZE_MAX, type Event, type State, type User } from './contract';
import type { TaskInput } from './operations';

export const uniqueSuffix = (): string => randomUUID().slice(0, 8);
export const uniqueName = (label: string): string => `${label} ${uniqueSuffix()}`;

export interface TaskSetup {
  /** Who creates the task (and so may cancel it). Default: a-admin. */
  creator?: User;
  /** assigneePool as user ids. Default: [worker]. */
  pool?: string[];
  /** Who claims, submits and completes. Default: a-user1. */
  worker?: User;
}

export class Tasks {
  constructor(private readonly api: Api) {}

  async create(creator: User, overrides: TaskInput = {}): Promise<TaskDto> {
    const input: TaskInput = { name: uniqueName('test task'), category: 'BUG', ...overrides };
    return expectData<TaskDto>(await this.api.createTask(creator, input), 'createTask');
  }

  async move(task: TaskDto, actor: User, event: Event): Promise<TaskDto> {
    return expectData<TaskDto>(await this.api.transitionTask(actor, task.id, event), 'transitionTask');
  }

  async read(reader: User, taskId: string): Promise<TaskDto> {
    return expectData<TaskDto>(await this.api.getTask(reader, taskId), 'task');
  }

  /**
   * A fresh task driven through the workflow into `state` by the users the
   * contract allows to do each step.
   */
  async inState(state: State, setup: TaskSetup = {}): Promise<TaskDto> {
    const creator = setup.creator ?? A_ADMIN;
    const worker = setup.worker ?? A_USER1;
    let task = await this.create(creator, { assigneePool: setup.pool ?? [worker.id] });

    const path: Record<State, [User, Event][]> = {
      Open: [],
      InProgress: [[worker, 'CLAIM']],
      InReview: [[worker, 'CLAIM'], [worker, 'SUBMIT_FOR_REVIEW']],
      Done: [[worker, 'CLAIM'], [worker, 'SUBMIT_FOR_REVIEW'], [worker, 'COMPLETE']],
      Canceled: [[creator, 'CANCEL']],
    };
    for (const [actor, event] of path[state]) {
      task = await this.move(task, actor, event);
    }
    return task;
  }

  /** Every task `user` can list, following endCursor to the last page. */
  async listAll(user: User): Promise<TaskDto[]> {
    const nodes: TaskDto[] = [];
    let after: string | null = null;
    do {
      const page: Connection = expectData<Connection>(
        await this.api.listTasks(user, { first: PAGE_SIZE_MAX, ...(after ? { after } : {}) }),
        'tasks',
      );
      nodes.push(...page.edges.map((edge) => edge.node));
      after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
    } while (after);
    return nodes;
  }
}
