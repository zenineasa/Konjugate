/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The hand-written SSP systems tests/engine/sspImport.mjs imports and runs (stages 2 and 3: transformations and unit conversions,
// an integer map on a setting relationship, a placeholder, signal dictionaries with a nested reference, enumerations, a Model
// Exchange FMU as a placeholder, a dictionary read and written across levels), kept here so tests/engine/sspRoundTrip.mjs exports the
// same systems back (docs/proposals/ssp.md, The round trip). Each runs with the tutorial FMUs (examples/tutorialFmus).

import { strToU8, zipSync } from 'fflate';

export const transformSsd = `<?xml version="1.0" encoding="UTF-8"?>
<ssd:SystemStructureDescription xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" version="2.0" name="Transforms">
  <ssd:System name="Transforms">
    <ssd:Connectors>
      <ssd:Connector name="yMm" kind="output"><ssc:Float64 unit="mm"/></ssd:Connector>
    </ssd:Connectors>
    <ssd:Elements>
      <ssd:Component name="Source" source="resources/Dahlquist.fmu">
        <ssd:Connectors>
          <ssd:Connector name="x" kind="output"><ssc:Float64 unit="m"/></ssd:Connector>
          <ssd:Connector name="k" kind="parameter"><ssc:Float64/></ssd:Connector>
        </ssd:Connectors>
        <ssd:ParameterBindings><ssd:ParameterBinding><ssd:ParameterValues><ssv:ParameterSet version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="k"><ssv:Float64 value="0.5"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet></ssd:ParameterValues></ssd:ParameterBinding></ssd:ParameterBindings>
      </ssd:Component>
      <ssd:Component name="Linear" source="resources/Feedthrough.fmu">
        <ssd:Connectors>
          <ssd:Connector name="Float64_continuous_input" kind="input"><ssc:Float64 unit="mm"/></ssd:Connector>
          <ssd:Connector name="Float64_continuous_output" kind="output"><ssc:Float64 unit="m"/></ssd:Connector>
          <ssd:Connector name="Int32_input" kind="input"><ssc:Int32/></ssd:Connector>
          <ssd:Connector name="Int32_output" kind="output"><ssc:Int32/></ssd:Connector>
        </ssd:Connectors>
      </ssd:Component>
      <ssd:Component name="Driver" source="resources/Feedthrough.fmu">
        <ssd:Connectors>
          <ssd:Connector name="Int32_input" kind="input"><ssc:Int32/></ssd:Connector>
          <ssd:Connector name="Int32_output" kind="output"><ssc:Int32/></ssd:Connector>
        </ssd:Connectors>
        <ssd:ParameterBindings><ssd:ParameterBinding><ssd:ParameterValues><ssv:ParameterSet version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="Int32_input"><ssv:Int32 value="1"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet></ssd:ParameterValues></ssd:ParameterBinding></ssd:ParameterBindings>
      </ssd:Component>
    </ssd:Elements>
    <ssd:Connections>
      <ssd:Connection startElement="Source" startConnector="x" endElement="Linear" endConnector="Float64_continuous_input">
        <ssc:LinearTransformation factor="0.5" offset="10"/>
      </ssd:Connection>
      <ssd:Connection startElement="Driver" startConnector="Int32_output" endElement="Linear" endConnector="Int32_input">
        <ssc:IntegerMappingTransformation>
          <ssc:MapEntry source="1" target="10"/>
          <ssc:MapEntry source="2" target="20"/>
        </ssc:IntegerMappingTransformation>
      </ssd:Connection>
      <ssd:Connection startElement="Linear" startConnector="Float64_continuous_output" endConnector="yMm"/>
    </ssd:Connections>
  </ssd:System>
  <ssd:Units>
    <ssc:Unit name="m"><ssc:BaseUnit m="1"/></ssc:Unit>
    <ssc:Unit name="mm"><ssc:BaseUnit m="1" factor="0.001"/></ssc:Unit>
  </ssd:Units>
  <ssd:DefaultExperiment startTime="0.0" stopTime="0.5"/>
</ssd:SystemStructureDescription>`;

export const mapEdgeSsd = `<?xml version="1.0" encoding="UTF-8"?>
<ssd:SystemStructureDescription xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" version="2.0" name="MapEdge">
  <ssd:System name="MapEdge">
    <ssd:Connectors>
      <ssd:Connector name="mappedOut" kind="output"><ssc:Float64/></ssd:Connector>
    </ssd:Connectors>
    <ssd:Elements>
      <ssd:Component name="Driver" source="resources/Feedthrough.fmu">
        <ssd:Connectors>
          <ssd:Connector name="Float64_continuous_input" kind="input"><ssc:Float64/></ssd:Connector>
          <ssd:Connector name="Float64_continuous_output" kind="output"><ssc:Float64/></ssd:Connector>
        </ssd:Connectors>
        <ssd:ParameterBindings><ssd:ParameterBinding><ssd:ParameterValues><ssv:ParameterSet version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="Float64_continuous_input"><ssv:Float64 value="0.9999999"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet></ssd:ParameterValues></ssd:ParameterBinding></ssd:ParameterBindings>
      </ssd:Component>
      <ssd:Component name="Sink" source="resources/Feedthrough.fmu">
        <ssd:Connectors>
          <ssd:Connector name="Int32_input" kind="input"><ssc:Int32/></ssd:Connector>
          <ssd:Connector name="Int32_output" kind="output"><ssc:Int32/></ssd:Connector>
        </ssd:Connectors>
      </ssd:Component>
    </ssd:Elements>
    <ssd:Connections>
      <ssd:Connection startElement="Driver" startConnector="Float64_continuous_output" endConnector="mappedOut">
        <ssc:IntegerMappingTransformation>
          <ssc:MapEntry source="1" target="10"/>
          <ssc:MapEntry source="2" target="20"/>
        </ssc:IntegerMappingTransformation>
      </ssd:Connection>
      <ssd:Connection startElement="Driver" startConnector="Float64_continuous_output" endElement="Sink" endConnector="Int32_input">
        <ssc:IntegerMappingTransformation>
          <ssc:MapEntry source="1" target="10"/>
          <ssc:MapEntry source="2" target="20"/>
        </ssc:IntegerMappingTransformation>
      </ssd:Connection>
    </ssd:Connections>
  </ssd:System>
  <ssd:DefaultExperiment startTime="0.0" stopTime="0.3"/>
</ssd:SystemStructureDescription>`;

export const placeholderSsd = `<?xml version="1.0" encoding="UTF-8"?>
<ssd:SystemStructureDescription xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" version="2.0" name="PlaceholderRun">
  <ssd:System name="PlaceholderRun">
    <ssd:Connectors>
      <ssd:Connector name="y" kind="output"><ssc:Float64/></ssd:Connector>
    </ssd:Connectors>
    <ssd:Elements>
      <ssd:Component name="Driver" source="resources/Feedthrough.fmu">
        <ssd:Connectors>
          <ssd:Connector name="Float64_continuous_input" kind="input"><ssc:Float64/></ssd:Connector>
          <ssd:Connector name="Float64_continuous_output" kind="output"><ssc:Float64/></ssd:Connector>
        </ssd:Connectors>
        <ssd:ParameterBindings><ssd:ParameterBinding><ssd:ParameterValues><ssv:ParameterSet version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="Float64_continuous_input"><ssv:Float64 value="4.25"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet></ssd:ParameterValues></ssd:ParameterBinding></ssd:ParameterBindings>
      </ssd:Component>
      <ssd:Component name="Stage">
        <ssd:Connectors>
          <ssd:Connector name="Float64_continuous_input" kind="input"><ssc:Float64/></ssd:Connector>
          <ssd:Connector name="Float64_continuous_output" kind="output"><ssc:Float64/></ssd:Connector>
        </ssd:Connectors>
      </ssd:Component>
    </ssd:Elements>
    <ssd:Connections>
      <ssd:Connection startElement="Driver" startConnector="Float64_continuous_output" endElement="Stage" endConnector="Float64_continuous_input"/>
      <ssd:Connection startElement="Stage" startConnector="Float64_continuous_output" endConnector="y"/>
    </ssd:Connections>
  </ssd:System>
  <ssd:DefaultExperiment startTime="0.0" stopTime="0.3"/>
</ssd:SystemStructureDescription>`;

export const dictSsd = `<?xml version="1.0" encoding="UTF-8"?>
<ssd:SystemStructureDescription xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" xmlns:ssb="http://ssp-standard.org/SSP1/SystemStructureSignalDictionary" version="2.0" name="DictRun">
  <ssd:System name="DictRun">
    <ssd:Connectors>
      <ssd:Connector name="busOut" kind="output"><ssc:Float64/></ssd:Connector>
    </ssd:Connectors>
    <ssd:Elements>
      <ssd:Component name="Producer" source="resources/Feedthrough.fmu">
        <ssd:Connectors>
          <ssd:Connector name="Float64_continuous_input" kind="input"><ssc:Float64/></ssd:Connector>
          <ssd:Connector name="Float64_continuous_output" kind="output"><ssc:Float64/></ssd:Connector>
        </ssd:Connectors>
        <ssd:ParameterBindings><ssd:ParameterBinding><ssd:ParameterValues><ssv:ParameterSet version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="Float64_continuous_input"><ssv:Float64 value="6.5"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet></ssd:ParameterValues></ssd:ParameterBinding></ssd:ParameterBindings>
      </ssd:Component>
      <ssd:SignalDictionaryReference name="Writer" dictionary="Bus">
        <ssd:Connectors><ssd:Connector name="val" kind="input"><ssc:Float64/></ssd:Connector></ssd:Connectors>
      </ssd:SignalDictionaryReference>
      <ssd:System name="Sub">
        <ssd:Connectors><ssd:Connector name="out" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors>
        <ssd:Elements>
          <ssd:SignalDictionaryReference name="Reader" dictionary="Bus">
            <ssd:Connectors><ssd:Connector name="val" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors>
          </ssd:SignalDictionaryReference>
          <ssd:Component name="Consumer" source="resources/Feedthrough.fmu">
            <ssd:Connectors>
              <ssd:Connector name="Float64_continuous_input" kind="input"><ssc:Float64/></ssd:Connector>
              <ssd:Connector name="Float64_continuous_output" kind="output"><ssc:Float64/></ssd:Connector>
            </ssd:Connectors>
          </ssd:Component>
        </ssd:Elements>
        <ssd:Connections>
          <ssd:Connection startElement="Reader" startConnector="val" endElement="Consumer" endConnector="Float64_continuous_input"/>
          <ssd:Connection startElement="Consumer" startConnector="Float64_continuous_output" endConnector="out"/>
        </ssd:Connections>
      </ssd:System>
    </ssd:Elements>
    <ssd:Connections>
      <ssd:Connection startElement="Producer" startConnector="Float64_continuous_output" endElement="Writer" endConnector="val"/>
      <ssd:Connection startElement="Sub" startConnector="out" endConnector="busOut"/>
    </ssd:Connections>
    <ssd:SignalDictionaries>
      <ssd:SignalDictionary name="Bus">
        <ssb:SignalDictionary version="2.0">
          <ssb:DictionaryEntry name="val"><ssc:Float64/></ssb:DictionaryEntry>
        </ssb:SignalDictionary>
      </ssd:SignalDictionary>
    </ssd:SignalDictionaries>
  </ssd:System>
  <ssd:DefaultExperiment startTime="0.0" stopTime="0.5"/>
</ssd:SystemStructureDescription>`;

export const enumSsd = `<?xml version="1.0" encoding="UTF-8"?>
<ssd:SystemStructureDescription xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" version="2.0" name="EnumRun">
  <ssd:System name="EnumRun">
    <ssd:Connectors>
      <ssd:Connector name="driverOut" kind="output"><ssc:Enumeration name="Option"/></ssd:Connector>
      <ssd:Connector name="sinkOut" kind="output"><ssc:Enumeration name="Option"/></ssd:Connector>
    </ssd:Connectors>
    <ssd:Elements>
      <ssd:Component name="Driver" source="resources/Feedthrough.fmu">
        <ssd:Connectors>
          <ssd:Connector name="Enumeration_input" kind="input"><ssc:Enumeration name="Option"/></ssd:Connector>
          <ssd:Connector name="Enumeration_output" kind="output"><ssc:Enumeration name="Option"/></ssd:Connector>
        </ssd:Connectors>
        <ssd:ParameterBindings><ssd:ParameterBinding><ssd:ParameterValues><ssv:ParameterSet version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="Enumeration_input"><ssv:Enumeration value="Option 2" name="Option"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet></ssd:ParameterValues></ssd:ParameterBinding></ssd:ParameterBindings>
      </ssd:Component>
      <ssd:Component name="Sink" source="resources/Feedthrough.fmu">
        <ssd:Connectors>
          <ssd:Connector name="Enumeration_input" kind="input"><ssc:Enumeration name="Option"/></ssd:Connector>
          <ssd:Connector name="Enumeration_output" kind="output"><ssc:Enumeration name="Option"/></ssd:Connector>
        </ssd:Connectors>
      </ssd:Component>
    </ssd:Elements>
    <ssd:Connections>
      <ssd:Connection startElement="Driver" startConnector="Enumeration_output" endConnector="driverOut"/>
      <ssd:Connection startElement="Driver" startConnector="Enumeration_output" endElement="Sink" endConnector="Enumeration_input">
        <ssc:EnumerationMappingTransformation>
          <ssc:MapEntry source="Option 1" target="Option 2"/>
          <ssc:MapEntry source="Option 2" target="Option 1"/>
        </ssc:EnumerationMappingTransformation>
      </ssd:Connection>
      <ssd:Connection startElement="Sink" startConnector="Enumeration_output" endConnector="sinkOut"/>
    </ssd:Connections>
  </ssd:System>
  <ssd:Enumerations>
    <ssc:Enumeration name="Option">
      <ssc:Item name="Option 1" value="1"/>
      <ssc:Item name="Option 2" value="2"/>
    </ssc:Enumeration>
  </ssd:Enumerations>
  <ssd:DefaultExperiment startTime="0.0" stopTime="0.4"/>
</ssd:SystemStructureDescription>`;

export const meModelDesc = `<?xml version="1.0" encoding="UTF-8"?>
<fmiModelDescription fmiVersion="2.0" modelName="MeOnly" guid="me-only-guid">
  <ModelExchange modelIdentifier="MeOnly"/>
  <ModelVariables>
    <ScalarVariable name="out" valueReference="1" causality="output" variability="continuous" initial="exact">
      <Real start="2.75"/>
    </ScalarVariable>
  </ModelVariables>
  <ModelStructure><Outputs><Unknown index="1"/></Outputs></ModelStructure>
</fmiModelDescription>`;

export const meSsd = `<?xml version="1.0" encoding="UTF-8"?>
<ssd:SystemStructureDescription xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" version="2.0" name="MeOnlyRun">
  <ssd:System name="MeOnlyRun">
    <ssd:Connectors><ssd:Connector name="y" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors>
    <ssd:Elements>
      <ssd:Component name="Plant" source="resources/MeOnly.fmu">
        <ssd:Connectors><ssd:Connector name="out" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors>
      </ssd:Component>
    </ssd:Elements>
    <ssd:Connections>
      <ssd:Connection startElement="Plant" startConnector="out" endConnector="y"/>
    </ssd:Connections>
  </ssd:System>
  <ssd:DefaultExperiment startTime="0.0" stopTime="0.3"/>
</ssd:SystemStructureDescription>`;

export const inoutSsd = `<?xml version="1.0" encoding="UTF-8"?>
<ssd:SystemStructureDescription xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" xmlns:ssb="http://ssp-standard.org/SSP1/SystemStructureSignalDictionary" version="2.0" name="InoutDictRun">
  <ssd:System name="InoutDictRun">
    <ssd:Connectors>
      <ssd:Connector name="rootOut" kind="output"><ssc:Float64/></ssd:Connector>
      <ssd:Connector name="subOut" kind="output"><ssc:Float64/></ssd:Connector>
      <ssd:Connector name="downOut" kind="output"><ssc:Float64/></ssd:Connector>
    </ssd:Connectors>
    <ssd:Elements>
      <ssd:Component name="RootWriter" source="resources/Feedthrough.fmu">
        <ssd:Connectors>
          <ssd:Connector name="Float64_continuous_input" kind="input"><ssc:Float64/></ssd:Connector>
          <ssd:Connector name="Float64_continuous_output" kind="output"><ssc:Float64/></ssd:Connector>
        </ssd:Connectors>
        <ssd:ParameterBindings><ssd:ParameterBinding><ssd:ParameterValues><ssv:ParameterSet version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="Float64_continuous_input"><ssv:Float64 value="8.5"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet></ssd:ParameterValues></ssd:ParameterBinding></ssd:ParameterBindings>
      </ssd:Component>
      <ssd:Component name="RootReader" source="resources/Feedthrough.fmu">
        <ssd:Connectors>
          <ssd:Connector name="Float64_continuous_input" kind="input"><ssc:Float64/></ssd:Connector>
          <ssd:Connector name="Float64_continuous_output" kind="output"><ssc:Float64/></ssd:Connector>
        </ssd:Connectors>
      </ssd:Component>
      <ssd:SignalDictionaryReference name="RootBus" dictionary="Bus">
        <ssd:Connectors>
          <ssd:Connector name="shared" kind="inout"><ssc:Float64/></ssd:Connector>
          <ssd:Connector name="down" kind="inout"><ssc:Float64/></ssd:Connector>
        </ssd:Connectors>
      </ssd:SignalDictionaryReference>
      <ssd:System name="Sub">
        <ssd:Connectors><ssd:Connector name="seen" kind="output"><ssc:Float64/></ssd:Connector><ssd:Connector name="seenDown" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors>
        <ssd:Elements>
          <ssd:SignalDictionaryReference name="SubBus" dictionary="Bus">
            <ssd:Connectors>
              <ssd:Connector name="shared" kind="inout"><ssc:Float64/></ssd:Connector>
              <ssd:Connector name="down" kind="inout"><ssc:Float64/></ssd:Connector>
            </ssd:Connectors>
          </ssd:SignalDictionaryReference>
          <ssd:Component name="InnerDown" source="resources/Feedthrough.fmu">
            <ssd:Connectors>
              <ssd:Connector name="Float64_continuous_input" kind="input"><ssc:Float64/></ssd:Connector>
              <ssd:Connector name="Float64_continuous_output" kind="output"><ssc:Float64/></ssd:Connector>
            </ssd:Connectors>
          </ssd:Component>
          <ssd:Component name="InnerSrc" source="resources/Feedthrough.fmu">
            <ssd:Connectors>
              <ssd:Connector name="Float64_continuous_input" kind="input"><ssc:Float64/></ssd:Connector>
              <ssd:Connector name="Float64_continuous_output" kind="output"><ssc:Float64/></ssd:Connector>
            </ssd:Connectors>
            <ssd:ParameterBindings><ssd:ParameterBinding><ssd:ParameterValues><ssv:ParameterSet version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="Float64_continuous_input"><ssv:Float64 value="3.25"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet></ssd:ParameterValues></ssd:ParameterBinding></ssd:ParameterBindings>
          </ssd:Component>
          <ssd:Component name="InnerSink" source="resources/Feedthrough.fmu">
            <ssd:Connectors>
              <ssd:Connector name="Float64_continuous_input" kind="input"><ssc:Float64/></ssd:Connector>
              <ssd:Connector name="Float64_continuous_output" kind="output"><ssc:Float64/></ssd:Connector>
            </ssd:Connectors>
          </ssd:Component>
        </ssd:Elements>
        <ssd:Connections>
          <ssd:Connection startElement="InnerSrc" startConnector="Float64_continuous_output" endElement="SubBus" endConnector="shared"/>
          <ssd:Connection startElement="SubBus" startConnector="shared" endElement="InnerSink" endConnector="Float64_continuous_input"/>
          <ssd:Connection startElement="InnerSink" startConnector="Float64_continuous_output" endConnector="seen"/>
          <ssd:Connection startElement="SubBus" startConnector="down" endElement="InnerDown" endConnector="Float64_continuous_input"/>
          <ssd:Connection startElement="InnerDown" startConnector="Float64_continuous_output" endConnector="seenDown"/>
        </ssd:Connections>
      </ssd:System>
    </ssd:Elements>
    <ssd:Connections>
      <ssd:Connection startElement="RootBus" startConnector="shared" endElement="RootReader" endConnector="Float64_continuous_input"/>
      <ssd:Connection startElement="RootReader" startConnector="Float64_continuous_output" endConnector="rootOut"/>
      <ssd:Connection startElement="Sub" startConnector="seen" endConnector="subOut"/>
      <ssd:Connection startElement="RootWriter" startConnector="Float64_continuous_output" endElement="RootBus" endConnector="down"/>
      <ssd:Connection startElement="Sub" startConnector="seenDown" endConnector="downOut"/>
    </ssd:Connections>
    <ssd:SignalDictionaries>
      <ssd:SignalDictionary name="Bus">
        <ssb:SignalDictionary version="2.0">
          <ssb:DictionaryEntry name="shared"><ssc:Float64/></ssb:DictionaryEntry>
          <ssb:DictionaryEntry name="down"><ssc:Float64/></ssb:DictionaryEntry>
        </ssb:SignalDictionary>
      </ssd:SignalDictionary>
    </ssd:SignalDictionaries>
  </ssd:System>
  <ssd:DefaultExperiment startTime="0.0" stopTime="0.8"/>
</ssd:SystemStructureDescription>`;

// An SSP 1.0 system of two FMI 2.0 FMUs (examples/fmi/ThermalEquilibrium and examples/pidController/PidController): the hot body's
// temperature, in kelvin, is the controller's measurement in degC through SSP's unit conversion; the cold body's, scaled by a linear
// transformation, its setpoint; its gain a parameter value; its command the system's output.
export const ssp1Ssd = `<?xml version="1.0" encoding="UTF-8"?>
<ssd:SystemStructureDescription xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" version="1.0" name="Ssp1Pid">
  <ssd:System name="Ssp1Pid">
    <ssd:Connectors>
      <ssd:Connector name="command" kind="output"><ssc:Real unit="1"/></ssd:Connector>
    </ssd:Connectors>
    <ssd:Elements>
      <ssd:Component name="Bodies" source="resources/ThermalEquilibrium.fmu">
        <ssd:Connectors>
          <ssd:Connector name="Hot body.Temperature" kind="output"><ssc:Real unit="K"/></ssd:Connector>
          <ssd:Connector name="Cold body.Temperature" kind="output"><ssc:Real unit="K"/></ssd:Connector>
        </ssd:Connectors>
        <ssd:ElementGeometry x1="0" y1="0" x2="20" y2="10"/>
      </ssd:Component>
      <ssd:Component name="Controller" source="resources/PidController.fmu">
        <ssd:Connectors>
          <ssd:Connector name="measurement" kind="input"><ssc:Real unit="degC"/></ssd:Connector>
          <ssd:Connector name="setpoint" kind="input"><ssc:Real unit="degC"/></ssd:Connector>
          <ssd:Connector name="k" kind="parameter"><ssc:Real unit="1/K"/></ssd:Connector>
          <ssd:Connector name="command" kind="output"><ssc:Real unit="1"/></ssd:Connector>
        </ssd:Connectors>
        <ssd:ElementGeometry x1="40" y1="0" x2="60" y2="10"/>
        <ssd:ParameterBindings><ssd:ParameterBinding><ssd:ParameterValues><ssv:ParameterSet version="1.0" name="p"><ssv:Parameters><ssv:Parameter name="k"><ssv:Real value="0.25" unit="1/K"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet></ssd:ParameterValues></ssd:ParameterBinding></ssd:ParameterBindings>
      </ssd:Component>
    </ssd:Elements>
    <ssd:Connections>
      <ssd:Connection startElement="Bodies" startConnector="Hot body.Temperature" endElement="Controller" endConnector="measurement"/>
      <ssd:Connection startElement="Bodies" startConnector="Cold body.Temperature" endElement="Controller" endConnector="setpoint">
        <ssc:LinearTransformation factor="1.0" offset="25"/>
      </ssd:Connection>
      <ssd:Connection startElement="Controller" startConnector="command" endConnector="command"/>
    </ssd:Connections>
  </ssd:System>
  <ssd:Units>
    <ssc:Unit name="K"><ssc:BaseUnit K="1"/></ssc:Unit>
    <ssc:Unit name="degC"><ssc:BaseUnit K="1" offset="273.15"/></ssc:Unit>
    <ssc:Unit name="1/K"><ssc:BaseUnit K="-1"/></ssc:Unit>
    <ssc:Unit name="1"><ssc:BaseUnit/></ssc:Unit>
  </ssd:Units>
  <ssd:DefaultExperiment startTime="0.0" stopTime="20"/>
</ssd:SystemStructureDescription>`;

// The SSP 1.0 case, given the two FMI 2.0 FMUs' bytes.
export function ssp1Case({ thermalEquilibrium, pidController }) {
    return { fileName: 'ssp1Pid.ssp', files: { 'SystemStructure.ssd': ssp1Ssd, 'resources/ThermalEquilibrium.fmu': thermalEquilibrium, 'resources/PidController.fmu': pidController } };
}

// Every case as the files of its package, given the tutorial FMUs' bytes: { name: { fileName, files } }.
export function syntheticSspCases({ dahlquist, feedthrough }) {
    return {
        transforms: { fileName: 'transforms.ssp', files: { 'SystemStructure.ssd': transformSsd, 'resources/Dahlquist.fmu': dahlquist, 'resources/Feedthrough.fmu': feedthrough } },
        mapEdge: { fileName: 'mapEdge.ssp', files: { 'SystemStructure.ssd': mapEdgeSsd, 'resources/Feedthrough.fmu': feedthrough } },
        placeholder: { fileName: 'placeholder.ssp', files: { 'SystemStructure.ssd': placeholderSsd, 'resources/Feedthrough.fmu': feedthrough } },
        dictionary: { fileName: 'dictRun.ssp', files: { 'SystemStructure.ssd': dictSsd, 'resources/Feedthrough.fmu': feedthrough } },
        enumeration: { fileName: 'enumRun.ssp', files: { 'SystemStructure.ssd': enumSsd, 'resources/Feedthrough.fmu': feedthrough } },
        meOnly: { fileName: 'meOnly.ssp', files: { 'SystemStructure.ssd': meSsd, 'resources/MeOnly.fmu': zipSync({ 'modelDescription.xml': strToU8(meModelDesc) }) } },
        inoutDictionary: { fileName: 'inoutDict.ssp', files: { 'SystemStructure.ssd': inoutSsd, 'resources/Feedthrough.fmu': feedthrough } }
    };
}
