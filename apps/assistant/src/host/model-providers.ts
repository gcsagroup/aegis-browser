import z from '@deepseek-ai/schemastery';
import {Config as NativeConfig, apply, inject, name} from '@deepseek-ai/dsh-llm-pi-ai';
import {RetryPolicySchema} from '@deepseek-ai/dsh-llm';

// The official provider plugin still owns profiles, credentials, discovery,
// registration and serialization. Product defaults use that same schema and
// lifecycle; they do not add an execution/retry layer or rewrite old files.
const profile = z.object({...NativeConfig.dict!.providers.inner!.dict,
  // Wrap the official schema before setting a product default: mutating the
  // shared RetryPolicySchema would also change probes and other adapters.
  retryPolicy: z.union([RetryPolicySchema]).default({mode: 'normal', maxRetries: 1}),
});
export const Config: z = z.object({...NativeConfig.dict,
  providers: z.dict(profile).default({}).volatile(),
  reasoningDefaults: z.dict(z.object({baseURL: z.string().required(),
    models: z.dict(z.union(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])).required()})).default({}).volatile(),
});
export {apply, inject, name};
