import { createRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ImageGenAdminView, ProjectImageGenView } from '@sitewright/schema';

const api = vi.hoisted(() => ({
  getProjectImageGen: vi.fn(),
  setProjectImageGen: vi.fn(),
  getImageGenAdmin: vi.fn(),
  putImageGenAdmin: vi.fn(),
  getImageGenModels: vi.fn(),
  testImageGen: vi.fn(),
}));
vi.mock('../src/api', () => ({ api }));

import { AiImagesTile, aiImagesStatus } from '../src/views/settings/AiImagesTile';
import { ImageGenerationSettings, imageGenFormError, imageGenInput, type ImageGenerationSettingsHandle } from '../src/views/settings/ImageGenerationSettings';

const KLEIN = { ref: 'cloudflare:@cf/black-forest-labs/flux-2-klein-4b', label: 'FLUX.2 [klein] 4B', maxReferences: 4 };
const KLEIN9 = { ref: 'cloudflare:@cf/black-forest-labs/flux-2-klein-9b', label: 'FLUX.2 [klein] 9B', maxReferences: 4 };

const off: ProjectImageGenView = {
  enabled: false,
  available: true,
  models: { draft: KLEIN, final: KLEIN9, allowed: [] },
  today: { draft: { used: 3, limit: 40 }, final: { used: 1, limit: 10 } },
  canSwitch: true,
};

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
});

describe('the AI images tile (Website Settings)', () => {
  it('a member switches it on; the tile then says who did, and shows today’s use per quality', async () => {
    api.getProjectImageGen.mockResolvedValue(off);
    api.setProjectImageGen.mockResolvedValue({ ...off, enabled: true, changedBy: 'owner@client.test', changedAt: '2026-12-13T09:00:00.000Z' });
    render(<AiImagesTile projectId="p1" />);
    const sw = await screen.findByRole('switch', { name: 'Use AI-generated images on this project' });
    expect(sw).toBeEnabled();
    expect(sw).not.toBeChecked();
    expect(screen.getByText('FLUX.2 [klein] 4B · 3 of 40 today')).toBeInTheDocument();
    expect(screen.getByText('FLUX.2 [klein] 9B · 1 of 10 today')).toBeInTheDocument();
    fireEvent.click(sw);
    await waitFor(() => expect(api.setProjectImageGen).toHaveBeenCalledWith('p1', true));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Use AI-generated images on this project' })).toBeChecked());
    expect(screen.getByText(/owner@client\.test/)).toBeInTheDocument();
  });

  it('is not shown at all to someone who may not switch it (a client, on a project without its own agent key)', async () => {
    api.getProjectImageGen.mockResolvedValue({ ...off, enabled: true, canSwitch: false });
    const { container } = render(<AiImagesTile projectId="p1" />);
    await waitFor(() => expect(api.getProjectImageGen).toHaveBeenCalledWith('p1'));
    await act(async () => undefined);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByText('AI images')).toBeNull();
  });

  it('cannot be switched on while the instance has no service — but can still be switched off', async () => {
    const reason = 'AI image generation is not set up on this instance — an administrator adds a service in System Settings → AI.';
    api.getProjectImageGen.mockResolvedValue({ ...off, available: false, unavailableReason: reason, models: { draft: null, final: null, allowed: [] } });
    const { unmount } = render(<AiImagesTile projectId="p1" />);
    const sw = await screen.findByRole('switch', { name: 'Use AI-generated images on this project' });
    expect(sw).toBeDisabled();
    expect(sw).toHaveAccessibleDescription(reason);
    expect(screen.getAllByText('no model')).toHaveLength(2);
    unmount();
    api.getProjectImageGen.mockResolvedValue({ ...off, enabled: true, available: false, unavailableReason: reason });
    render(<AiImagesTile projectId="p1" />);
    expect(await screen.findByRole('switch', { name: 'Use AI-generated images on this project' })).toBeEnabled();
  });

  it('shows a refused save, and an unreadable state', async () => {
    api.getProjectImageGen.mockResolvedValue(off);
    api.setProjectImageGen.mockRejectedValue(new Error('only your agency (an admin or a developer) can switch AI images on or off for this project'));
    const { unmount } = render(<AiImagesTile projectId="p1" />);
    fireEvent.click(await screen.findByRole('switch', { name: 'Use AI-generated images on this project' }));
    expect(await screen.findByText('Not saved')).toBeInTheDocument();
    unmount();
    api.getProjectImageGen.mockRejectedValue(new Error('not found'));
    render(<AiImagesTile projectId="p1" />);
    expect(await screen.findByText('Unavailable')).toBeInTheDocument();
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('summarises the state', () => {
    expect(aiImagesStatus(null)).toEqual({ kind: 'default', label: 'Off' });
    expect(aiImagesStatus(off)).toEqual({ kind: 'default', label: 'Off' });
    expect(aiImagesStatus({ ...off, enabled: true })).toEqual({ kind: 'set', label: 'On' });
    expect(aiImagesStatus({ ...off, available: false })).toEqual({ kind: 'na', label: 'Not set up' });
  });
});

const empty: ImageGenAdminView = { cloudflare: null, openrouter: null, assistantHasOpenRouterKey: false, routes: {}, allowed: [], dailyLimits: { draft: 40, final: 10 } };
const ACCOUNT = 'ab'.repeat(16);

describe('AI images in System Settings', () => {
  it('builds the save: a switched-off section is removed, a blank secret is kept, models of a switched-off service are dropped', () => {
    const view: ImageGenAdminView = { ...empty, cloudflare: { accountId: ACCOUNT, hasToken: true }, openrouter: { hasKey: true, useAssistantKey: false } };
    const form = {
      cfOn: true,
      cfAccount: ` ${ACCOUNT} `,
      cfToken: '',
      orOn: false,
      orKey: '',
      orUseAssistant: false,
      routes: { draft: KLEIN.ref, final: 'openrouter:google/gemini-2.5-flash-image' },
      allowed: ['openrouter:google/gemini-2.5-flash-image', KLEIN9.ref],
      limits: { draft: '20', final: '5' },
    };
    expect(imageGenInput(form, view)).toEqual({
      cloudflare: { accountId: ACCOUNT },
      openrouter: null,
      routes: { draft: KLEIN.ref },
      allowed: [KLEIN9.ref],
      dailyLimits: { draft: 20, final: 5 },
    });
    expect(imageGenInput({ ...form, cfOn: false }, empty).cloudflare).toBeUndefined();
  });

  it('says what is missing before anything is saved', () => {
    const base = { cfOn: true, cfAccount: ACCOUNT, cfToken: 't', orOn: false, orKey: '', orUseAssistant: false, routes: {}, allowed: [], limits: { draft: '40', final: '10' } };
    expect(imageGenFormError(base, empty)).toBeNull();
    expect(imageGenFormError({ ...base, cfAccount: 'nope' }, empty)).toContain('32 hexadecimal');
    expect(imageGenFormError({ ...base, cfToken: '' }, empty)).toContain('API token');
    expect(imageGenFormError({ ...base, cfToken: '' }, { ...empty, cloudflare: { accountId: ACCOUNT, hasToken: true } })).toBeNull();
    expect(imageGenFormError({ ...base, orOn: true }, empty)).toContain('OpenRouter API key');
    expect(imageGenFormError({ ...base, orOn: true, orUseAssistant: true }, empty)).toBeNull();
    expect(imageGenFormError({ ...base, limits: { draft: '1.5', final: '10' } }, empty)).toContain('whole number');
  });

  it('sets Cloudflare up, picks the draft model, and saves with the rest of the settings', async () => {
    api.getImageGenAdmin.mockResolvedValue(empty);
    api.getImageGenModels.mockResolvedValue({ models: [{ ...KLEIN, provider: 'cloudflare', priceNote: '≈ $0.0011 a 1024×1024 image; about 95 a day free' }, { ...KLEIN9, provider: 'cloudflare' }] });
    api.putImageGenAdmin.mockImplementation(async () => ({ ...empty, cloudflare: { accountId: ACCOUNT, hasToken: true }, routes: { draft: KLEIN9.ref } }));
    const ref = createRef<ImageGenerationSettingsHandle>();
    render(<ImageGenerationSettings ref={ref} />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Use Cloudflare Workers AI' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Cloudflare account ID' }), { target: { value: ACCOUNT } });
    fireEvent.change(screen.getByLabelText('Cloudflare API token'), { target: { value: 'cf-token' } });
    // The test checks SAVED credentials, so it waits for the save.
    expect(screen.getByRole('button', { name: 'Test Cloudflare Workers AI' })).toBeDisabled();
    await waitFor(() => expect(api.getImageGenModels).toHaveBeenCalledTimes(1));
    const draft = screen.getByRole('combobox', { name: 'Draft model' });
    expect(await screen.findByRole('option', { name: 'Default — FLUX.2 [klein] 4B' })).toBeInTheDocument();
    fireEvent.change(draft, { target: { value: KLEIN9.ref } });
    expect(ref.current!.validate()).toBeNull();
    await act(async () => {
      await ref.current!.save();
    });
    expect(api.putImageGenAdmin).toHaveBeenCalledWith({
      cloudflare: { accountId: ACCOUNT, apiToken: 'cf-token' },
      openrouter: undefined,
      routes: { draft: KLEIN9.ref },
      allowed: [],
      dailyLimits: { draft: 40, final: 10 },
    });
    // Saved: the token field is blank again ("leave blank to keep"), and the test can run.
    expect(screen.getByLabelText('Cloudflare API token')).toHaveValue('');
    api.testImageGen.mockResolvedValue({ ok: false, error: 'the Cloudflare token was refused' });
    fireEvent.click(screen.getByRole('button', { name: 'Test Cloudflare Workers AI' }));
    expect(await screen.findByText('✗ the Cloudflare token was refused')).toBeInTheDocument();
  });

  it('OpenRouter with its own key, the allowed models, the limits — and a model list that cannot be read', async () => {
    const OR = [
      { ref: 'openrouter:google/gemini-2.5-flash-image', label: 'Google: Nano Banana', maxReferences: 3, provider: 'openrouter' },
      { ref: 'openrouter:black-forest-labs/flux.2-pro', label: 'FLUX.2 Pro', maxReferences: 8, provider: 'openrouter' },
    ];
    api.getImageGenAdmin.mockResolvedValue({ ...empty, assistantHasOpenRouterKey: true, routes: { final: 'openrouter:acme/retired' } });
    api.getImageGenModels.mockResolvedValue({ models: [{ ...KLEIN, provider: 'cloudflare' }, ...OR], errors: [{ provider: 'cloudflare', error: 'list unreadable' }] });
    api.putImageGenAdmin.mockImplementation(async () => ({ ...empty, openrouter: { hasKey: true, useAssistantKey: false } }));
    api.testImageGen.mockResolvedValue({ ok: true });
    const ref = createRef<ImageGenerationSettingsHandle>();
    render(<ImageGenerationSettings ref={ref} />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Use OpenRouter' }));
    expect(await screen.findByText('Cloudflare Workers AI: list unreadable')).toBeInTheDocument();
    // Only the models of a service that is on are offered.
    expect(await screen.findByRole('checkbox', { name: /Google: Nano Banana/ })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /FLUX\.2 \[klein\] 4B/ })).toBeNull();
    // A stored choice the list no longer has stays selectable, so a save does not silently change it.
    expect(screen.getByRole('option', { name: 'openrouter:acme/retired' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Filter models' }), { target: { value: 'zzz' } });
    expect(screen.getByText('No model matches.')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Filter models' }), { target: { value: 'flux' } });
    expect(screen.queryByRole('checkbox', { name: /Google: Nano Banana/ })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: /FLUX\.2 Pro/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Filter models' }), { target: { value: 'zzz' } });
    expect(screen.getByRole('checkbox', { name: /FLUX\.2 Pro/ })).toBeChecked(); // a ticked model stays listed under any filter
    fireEvent.change(screen.getByRole('textbox', { name: 'Filter models' }), { target: { value: '' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Final model' }), { target: { value: '' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /Use the AI assistant’s OpenRouter key/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Use the AI assistant’s OpenRouter key/ }));
    fireEvent.change(screen.getByLabelText('OpenRouter API key'), { target: { value: 'or-key' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Finals per project per day' }), { target: { value: '3' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Drafts per project per day' }), { target: { value: '-1' } });
    expect(ref.current!.validate()).toContain('whole number');
    await expect(ref.current!.save()).rejects.toThrow('whole number');
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Drafts per project per day' }), { target: { value: '12' } });
    await act(async () => {
      await ref.current!.save();
    });
    expect(api.putImageGenAdmin).toHaveBeenCalledWith({
      cloudflare: undefined,
      openrouter: { useAssistantKey: false, apiKey: 'or-key' },
      routes: {},
      allowed: ['openrouter:black-forest-labs/flux.2-pro'],
      dailyLimits: { draft: 12, final: 3 },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Test OpenRouter' }));
    expect(await screen.findByText('✓ Connected')).toBeInTheDocument();
  });

  it('says so when the set-up cannot be read, and when a test call fails outright', async () => {
    api.getImageGenAdmin.mockRejectedValueOnce(new Error('encryption key missing'));
    const { unmount } = render(<ImageGenerationSettings />);
    expect(await screen.findByText('encryption key missing')).toBeInTheDocument();
    unmount();
    api.getImageGenAdmin.mockResolvedValue({ ...empty, cloudflare: { accountId: ACCOUNT, hasToken: true } });
    api.getImageGenModels.mockRejectedValue(new Error('lists down'));
    api.testImageGen.mockRejectedValue(new Error('network down'));
    render(<ImageGenerationSettings />);
    expect(await screen.findByText('lists down')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Test Cloudflare Workers AI' }));
    expect(await screen.findByText('✗ network down')).toBeInTheDocument();
  });

  it('an untouched section saves nothing; the assistant’s key is offered only when the assistant has one', async () => {
    api.getImageGenAdmin.mockResolvedValue(empty);
    api.getImageGenModels.mockResolvedValue({ models: [] });
    const ref = createRef<ImageGenerationSettingsHandle>();
    render(<ImageGenerationSettings ref={ref} />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Use OpenRouter' }));
    expect(screen.getByRole('checkbox', { name: /Use the AI assistant’s OpenRouter key/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Use OpenRouter' }));
    await act(async () => {
      await ref.current!.save();
    });
    expect(api.putImageGenAdmin).not.toHaveBeenCalled();
  });
});
