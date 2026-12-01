/**
 * Builders that set up test data through the public API only.
 *
 * Each test creates the tasks it changes, with unique names and external
 * references, so tests never depend on each other or on run order. Seed tasks
 * are only read, or used where a rejected request cannot change them.
 */

import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach } from 'vitest';
import { expectData, type TaskDto } from './assertions';
import { as, resetService } from './client';
import { A_ADMIN, A_USER1, type Event, type State, type User } from './contract';
import { createTask, getTask, transitionTask, type TaskInput } from './operations';

export const uniqueSuffix = (): string => randomUUID().slice(0, 8);
export const uniqueName = (label: string): string => `${label} ${uniqueSuffix()}`;

export async function newTask(creator: User, overrides: TaskInput = {}): Promise<TaskDto> {
  const input: TaskInput = { name: uniqueName('test task'), category: 'BUG', ...overrides };
  return expectData<TaskDto>(await createTask(as(creator), input), 'createTask');
}

export async function move(task: TaskDto, actor: User, event: Event): Promise<TaskDto> {
  return expectData<TaskDto>(await transitionTask(as(actor), task.id, event), 'transitionTask');
}

export async function readTask(reader: User, taskId: string): Promise<TaskDto> {
  return expectData<TaskDto>(await getTask(as(reader), taskId), 'task');
}

export interface TaskSetup {
  /** Who creates the task (and so may cancel it). Default: a-admin. */
  creator?: User;
  /** assigneePool as user ids. Default: [worker]. */
  pool?: string[];
  /** Who claims, submits and completes. Default: a-user1. */
  worker?: User;
}

/**
 * A fresh task driven through the workflow into `state` by the users the
 * contract allows to do each step.
 */
export async function taskInState(state: State, setup: TaskSetup = {}): Promise<TaskDto> {
  const creator = setup.creator ?? A_ADMIN;
  const worker = setup.worker ?? A_USER1;
  let task = await newTask(creator, { assigneePool: setup.pool ?? [worker.id] });

  const path: Record<State, [User, Event][]> = {
    Open: [],
    InProgress: [[worker, 'CLAIM']],
    InReview: [[worker, 'CLAIM'], [worker, 'SUBMIT_FOR_REVIEW']],
    Done: [[worker, 'CLAIM'], [worker, 'SUBMIT_FOR_REVIEW'], [worker, 'COMPLETE']],
    Canceled: [[creator, 'CANCEL']],
  };
  for (const [actor, event] of path[state]) {
    task = await move(task, actor, event);
  }
  return task;
}

/**
 * For the few tests that assert exact seed counts: restore the seed before
 * each test through the service's reset hook, or skip when there is none.
 */
export function useFreshSeed(): void {
  let resetAvailable = false;
  beforeAll(async () => {
    resetAvailable = await resetService();
  });
  beforeEach(async (context) => {
    if (!resetAvailable) {
      context.skip('Service has no seed reset hook (RESET_URL); exact seed counts cannot be asserted');
    }
    await resetService();
  });
}
