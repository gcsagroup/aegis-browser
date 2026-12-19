import * as React from 'react';
import * as ReactJsx from 'react/jsx-runtime';
import * as ReactDOM from 'react-dom';
import * as ReactDOMClient from 'react-dom/client';
import * as Cordis from '@deepseek-ai/cordis';
import * as Zod from 'zod';
import * as Store from '@deepseek-ai/dsh-client-store';

/** Real shared namespaces required by this controlled graph; no empty placeholders. */
export function getAssistantStaticModules() {
  const modules = {
    react: React, 'react/jsx-runtime': ReactJsx,
    'react-dom': ReactDOM, 'react-dom/client': ReactDOMClient,
    '@deepseek-ai/cordis': Cordis, zod: Zod,
    '@deepseek-ai/dsh-client-store': Store,
  };
  return Object.entries(modules).map(([id, namespace]) => ({ id, factory: () => namespace }));
}

export const ASSISTANT_PLATFORM_MODULES = Object.freeze(getAssistantStaticModules().map(module => module.id));
