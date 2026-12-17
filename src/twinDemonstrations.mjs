/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The live twin's demonstrations (docs/connectingADataSource.md, "Demonstrations"): for each, the model opened in the project window
// and the recording played to its twin, both in examples/ (`project` relative to examples/, `log` to examples/dataSources/); the
// pace it plays at unless the dialog chooses another (a speed of the twin's file source: times faster than real time, or 'Infinity'
// as fast as the twin can follow); the quantity of its model by which the twin window knows that model is open (`marker`, the
// quantity's label as the twin lists it); and `whose`, the word its messages name it by. The twin window offers one button for each
// (src/twinWindow/index.html, data-demo).
export const twinDemonstrations = Object.freeze({
    // A heated tank's six hours, steady.
    steady: { project: 'dataSources/simulatedTankRig.kjt', log: 'simulatedTankRig.csv', speed: '600', marker: 'Water tank · Water temperature', whose: 'rig' },
    // The same tank with a heat loss that grows 10% an hour.
    drifting: { project: 'dataSources/simulatedTankRig.kjt', log: 'simulatedTankRigDrifting.csv', speed: '600', marker: 'Water tank · Water temperature', whose: 'rig' },
    // The steady recording as a plant's logger would keep it (instrument tags, kW and °C), for the twin's setup to match.
    plant: { project: 'dataSources/simulatedTankRig.kjt', log: 'simulatedTankRigPlant.csv', speed: '600', marker: 'Water tank · Water temperature', whose: 'rig' },
    // A house of three rooms, their heaters, the weather and the sun, a day of it (scripts/generateHouseTwin.mjs), for a room with many
    // signals: a day at 1200× is a minute and a bit.
    house: { project: 'dataSources/smartHouse.kjt', log: 'smartHouse.csv', speed: '1200', marker: 'Living room · Air temperature', whose: 'house' },
    // A DC motor that answers its voltage within half a second (scripts/generateMotorTwin.mjs), played as it happened, to steer by hand.
    motor: { project: 'dataSources/dcMotor.kjt', log: 'dcMotor.csv', speed: '1', marker: 'Motor · Speed', whose: 'motor' },
    // Lorenz's chaotic ring of forty sites (examples/papers/lorenz96Ring.md), every site read with noise, followed by the estimator with
    // the setup the example keeps: forty copies of the model, a move at every reading. Each move takes longer than the 0.05 of data it
    // covers, so it plays as fast as the twin can follow rather than skip moves to keep up.
    ring: { project: 'papers/lorenz96Ring.kjt', log: 'lorenz96Readings.csv', speed: 'Infinity', marker: 'Site 1 · Value', whose: 'ring' },
    // Through a simulated device (src/twinDemoDevices.mjs): the recording served by BACnet or Modbus, followed with the real steps.
    houseBacnet: { project: 'dataSources/smartHouse.kjt', log: 'smartHouse.csv', speed: '1200', marker: 'Living room · Air temperature', whose: 'house', device: 'bacnet' },
    motorModbus: { project: 'dataSources/dcMotor.kjt', log: 'dcMotor.csv', speed: '1', marker: 'Motor · Speed', whose: 'motor', device: 'modbus', registerMap: 'motorDriveRegisters.csv' }
});

export const twinDemonstrationVariants = Object.freeze(Object.keys(twinDemonstrations));
