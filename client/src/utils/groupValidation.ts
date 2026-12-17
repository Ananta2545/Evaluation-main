import { z } from 'zod';

export const GROUP_NAME_MAX = 80;
export const GROUP_MEMBERS_MAX = 49;

export const groupNameSchema = z
	.string()
	.trim()
	.min(1, 'Group name is required')
	.max(GROUP_NAME_MAX, `Group name must be at most ${GROUP_NAME_MAX} characters`);

export const createGroupSchema = z.object({
	name: groupNameSchema,
	participantIds: z
		.array(z.string().min(1))
		.min(1, 'Select at least 1 member')
		.max(GROUP_MEMBERS_MAX, `Group cannot exceed ${GROUP_MEMBERS_MAX + 1} members`),
});
