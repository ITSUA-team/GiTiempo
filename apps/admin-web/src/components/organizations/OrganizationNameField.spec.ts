import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import PrimeVue from 'primevue/config';
import { giTiempoPrimeVueOptions } from '@gitiempo/web-config/theme';

import OrganizationNameField from './OrganizationNameField.vue';

type NameFieldProps = InstanceType<typeof OrganizationNameField>['$props'];

function mountField(overrides: Partial<NameFieldProps> = {}) {
  return mount(OrganizationNameField, {
    props: { modelValue: '', ...overrides },
    global: {
      plugins: [[PrimeVue, giTiempoPrimeVueOptions]],
    },
  });
}

describe('OrganizationNameField', () => {
  it('labels the input and echoes the typed value through the model', async () => {
    const wrapper = mountField({ modelValue: 'Acme Corp' });
    const label = wrapper.get('label');
    const input = wrapper.get('input');

    expect(label.text()).toBe('Display name');
    expect(label.attributes('for')).toBe(input.attributes('id'));
    expect((input.element as HTMLInputElement).value).toBe('Acme Corp');

    await input.setValue('Acme Corporation');

    expect(wrapper.emitted('update:modelValue')).toEqual([
      ['Acme Corporation'],
    ]);
  });

  it('marks the field invalid and links the inline error text', async () => {
    const wrapper = mountField({ error: 'Organization name is required.' });
    const input = wrapper.get('input');
    const describedBy = input.attributes('aria-describedby');

    expect(input.attributes('aria-invalid')).toBe('true');
    expect(describedBy).toBeDefined();
    expect(wrapper.get(`#${describedBy}`).text()).toBe(
      'Organization name is required.',
    );
  });

  it('renders the helper text as a described target', () => {
    const wrapper = mountField({
      helperText: 'The GitHub login stays acme-corp.',
    });
    const input = wrapper.get('input');
    const describedBy = input.attributes('aria-describedby');

    expect(describedBy).toBeDefined();
    expect(wrapper.get(`#${describedBy}`).text()).toContain(
      'The GitHub login stays acme-corp.',
    );
  });

  it('has no described target without error or helper text', () => {
    const wrapper = mountField();

    expect(wrapper.get('input').attributes('aria-describedby')).toBeUndefined();
  });
});
