# detector-training

## ADDED Requirements

### Requirement: Train on clean material

The training SHALL use only our own renders, openly licensed data recorded with source and licence, and photos taken for this project. It SHALL NOT use DocAligner's weights or predictions.

#### Scenario: New data source

- **WHEN** a data source is added
- **THEN** its origin, licence and attribution are recorded in the data manifest
- **AND** the build of the data set fails for a source without an entry

### Requirement: Earn the switch

A model of ours SHALL become the default only by the owner's decision, after a report compared it with the current default on the same pictures and it scanned pages on a phone. Where it is weaker SHALL be written in its package's README. Before a release, the default model SHALL be compared with DocAligner on photos of the owner that were never used for training.

#### Scenario: Compare the models

- **WHEN** a training run that may give the default model ends
- **THEN** a report compares both models on the same pictures, public photographs among them

#### Scenario: Final check before the release

- **WHEN** a release is prepared
- **THEN** both models have been compared on the owner's photos
- **AND** the owner has seen the result before anything is published

### Requirement: Say what the weights are

The package of our model SHALL name the file's checksum, the training configuration and code it came from, its training sources with their licences, and its known limits.

#### Scenario: Another file

- **WHEN** the model file changes and the README does not
- **THEN** a test fails
