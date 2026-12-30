import * as z from 'zod'
export const mode = z.enum(['code', 'test', 'research', 'pause'])
export const command = z.object({
  key: z.uuid(),
  name: z
    .string()
    .trim()
    .regex(/^[\p{L}\d_-]{1,14}$/u)
    .optional(),
  mode: mode.optional(),
  message: z.string().trim().min(1).max(180).optional(),
  move: z.union([z.int().min(0).max(8), z.enum(['sit', 'stand', 'reset'])]).optional(),
  done: z.boolean().optional(),
  avatar: z.int().min(0).max(4).optional(),
  receipt: z.uuid().optional(),
  profile: z.uuid().optional(),
  focus: z.boolean().optional(),
  leave: z.boolean().optional(),
  revoke: z.boolean().optional(),
})
