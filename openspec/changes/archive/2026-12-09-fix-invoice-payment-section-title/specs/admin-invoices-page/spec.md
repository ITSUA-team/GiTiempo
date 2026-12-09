# Spec Delta

## ADDED Requirements

### Requirement: Consistent payment section heading on invoice details

The admin invoice detail page SHALL display **Payment instructions** as the payment section heading on desktop and mobile in both Time entry and Task modes.

#### Scenario: Read the payment section in Time entry mode

- **GIVEN** an authorized user opens an invoice saved in Time entry mode
- **WHEN** the detail page is displayed on desktop or mobile
- **THEN** the payment section heading reads exactly **Payment instructions**

#### Scenario: Read the payment section in Task mode

- **GIVEN** an authorized user opens an invoice saved in Task mode
- **WHEN** the detail page is displayed on desktop or mobile
- **THEN** the payment section heading reads exactly **Payment instructions**
