import * as React from 'react';
import * as ReactJsx from 'react/jsx-runtime';
import * as ReactDOM from 'react-dom';
import * as ReactDOMClient from 'react-dom/client';
import * as Cordis from '@deepseek-ai/cordis';
import * as Zod from 'zod';
import * as Store from '@deepseek-ai/dsh-client-store';
import * as Slots from '@deepseek-ai/dsh-client-ui-slots';

/** Real shared namespaces required by this controlled graph; no empty placeholders. */
export function getAssistantStaticModules(): Record<string, unknown> {
  return {
    react: React, 'react/jsx-runtime': ReactJsx,
    'react-dom': ReactDOM, 'react-dom/client': ReactDOMClient,
    '@deepseek-ai/cordis': Cordis, zod: Zod,
    '@deepseek-ai/dsh-client-store': Store,
    '@deepseek-ai/dsh-client-ui-slots': Slots,
  };
}

export const ASSISTANT_PLATFORM_MODULES = Object.freeze(Object.keys(getAssistantStaticModules()));
