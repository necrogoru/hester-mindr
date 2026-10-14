# Spec Delta

## ADDED Requirements

### Requirement: Keyboard navigation keeps the selected task visible

When the selection changes in the task list, the system MUST scroll the list so the selected task row is fully visible. The previous selection does not change scroll behavior otherwise.

#### Scenario: Selection moves past the last visible row
- **WHEN** the user moves the selection down to a task row below the visible area
- **THEN** the task list scrolls so that row is fully visible

#### Scenario: Selection moves above the first visible row
- **WHEN** the user moves the selection up to a task row above the visible area
- **THEN** the task list scrolls so that row is fully visible

#### Scenario: Selected row is already visible
- **WHEN** the user moves the selection to a row that is already fully within the visible area
- **THEN** the task list does not scroll

#### Scenario: Selection is preserved across a re-render
- **WHEN** the task list re-renders because of a refresh, resize, or status change while a task is selected
- **THEN** the selected task row remains fully visible
