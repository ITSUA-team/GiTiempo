import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import PrimeVueButton from 'primevue/button';

import OrganizationInstallStatus from './OrganizationInstallStatus.vue';

type InstallStatusProps =
  InstanceType<typeof OrganizationInstallStatus>['$props'];

const tooltipDirective = {
  mounted(el: HTMLElement, binding: { value: unknown }): void {
    el.setAttribute('data-tooltip', String(binding.value));
  },
};

function mountStatus(status: InstallStatusProps['status']) {
  return mount(OrganizationInstallStatus, {
    props: { status },
    global: {
      directives: { tooltip: tooltipDirective },
    },
  });
}

describe('OrganizationInstallStatus', () => {
  it('renders nothing when the status is null', () => {
    const wrapper = mountStatus(null);

    expect(
      wrapper.find('[data-testid="organization-install-status"]').exists(),
    ).toBe(false);
    expect(wrapper.text()).toBe('');
  });

  it('renders a non-interactive check icon when verified', () => {
    const wrapper = mountStatus('verified');

    expect(wrapper.attributes('data-testid')).toBe(
      'organization-install-status',
    );
    expect(wrapper.attributes('data-tooltip')).toBe('GitHub App installed');
    expect(
      wrapper
        .get('[data-testid="organization-install-status-verified"]')
        .find('svg')
        .exists(),
    ).toBe(true);
    expect(wrapper.find('button').exists()).toBe(false);
  });

  it('renders a spinner with the checking tooltip when checking', () => {
    const wrapper = mountStatus('checking');

    expect(wrapper.attributes('data-tooltip')).toBe(
      'Checking App installation…',
    );
    expect(
      wrapper
        .get('[data-testid="organization-install-status-checking"]')
        .find('.pi-spinner')
        .exists(),
    ).toBe(true);
  });

  it('renders a compact warn call-to-action when needs-install and emits install on click', async () => {
    const wrapper = mountStatus('needs-install');
    const button = wrapper.get(
      '[data-testid="organization-install-status-needs-install"]',
    );
    const trigger = wrapper.findComponent(PrimeVueButton);

    expect(button.element.tagName).toBe('BUTTON');
    expect(button.attributes('aria-label')).toBe('Install App required');
    expect(button.find('svg').exists()).toBe(true);
    expect(trigger.props('severity')).toBe('warn');
    expect(trigger.props('variant')).toBe('text');
    expect(trigger.props('size')).toBe('small');
    expect(wrapper.attributes('data-tooltip')).toBe('Install App required');

    await button.trigger('click');

    expect(wrapper.emitted('install')).toHaveLength(1);
  });

  it('renders a non-interactive warning icon when suspended', () => {
    const wrapper = mountStatus('suspended');

    expect(wrapper.attributes('data-tooltip')).toBe(
      'App suspended — reverify needed',
    );
    expect(
      wrapper
        .get('[data-testid="organization-install-status-suspended"]')
        .find('svg')
        .exists(),
    ).toBe(true);
    expect(wrapper.find('button').exists()).toBe(false);
  });

  it('renders a non-interactive warning icon when unavailable', () => {
    const wrapper = mountStatus('unavailable');

    expect(wrapper.attributes('data-tooltip')).toBe('App unavailable');
    expect(
      wrapper
        .get('[data-testid="organization-install-status-unavailable"]')
        .find('svg')
        .exists(),
    ).toBe(true);
    expect(wrapper.find('button').exists()).toBe(false);
  });
});
