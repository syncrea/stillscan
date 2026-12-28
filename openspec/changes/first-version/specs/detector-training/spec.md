# detector-training

## ADDED Requirements

### Requirement: Train on clean material

The training SHALL use only our own renders, openly licensed data recorded with source and licence, and photos taken for this project. It SHALL NOT use DocAligner's weights or predictions.

#### Scenario: New data source

- **WHEN** a data source is added
- **THEN** its origin, licence and attribution are recorded in the data manifest
- **AND** the build of the data set fails for a source without an entry

### Requirement: Earn the switch

Our model SHALL replace DocAligner only when it matches it on photos that were never used for training.

#### Scenario: Compare the models

- **WHEN** a training run ends
- **THEN** a report compares both models on the same photo test set
