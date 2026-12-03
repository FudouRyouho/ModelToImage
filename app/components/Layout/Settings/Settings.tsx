import type React from 'react';
import { Camera, Monitor, Sun, Play, Box, Download } from 'lucide-react';
import { useDispatch, useSelector } from 'react-redux';
import {
  resetOption,
  selectConfig,
  updateCameraFov,
  updateCameraAspect,
  updateSceneBackground,
  updateAmbientLight,
  updateDirectionalLight,
  updateAnimation,
  updateModelPosition,
  updateModelSize,
  updateOutput,
} from '~/store/configSlince';
import {
  CONFIG_RANGES,
  gifQualityFromUi,
  gifQualityToUi,
} from '~/config/configRanges';
import { usePrefersReducedMotion } from '~/utils/turntable';
import type { RootState } from '~/store/store';
import NumberInput from './Components/NumberInput';
import ColorInput from './Components/ColorInput';
import CheckboxInput from './Components/CheckboxInput';
import AspectInput from './Components/AspectInput';
import Vector3Input from './Components/Vector3Input';
import SettingsCard from './Components/Settings-card';
import SelectMenu from './Components/SelectMenu';

const Settings: React.FC = () => {
  const dispatch = useDispatch();
  const config = useSelector((state: RootState) => selectConfig(state));
  const reducedMotion = usePrefersReducedMotion();

  return (
    <div className="mti-settings-list">
      {/* Camera Settings */}
      <SettingsCard label="Camera" Icon={Camera}>
        <NumberInput
          label="FOV"
          value={config.camera.fov}
          onChange={(value) => dispatch(updateCameraFov(value))}
          onReset={() => dispatch(resetOption({ path: 'camera.fov' }))}
          range={CONFIG_RANGES.fov}
          notifyOnReset={{
            type: 'success',
            message: 'Camera FOV has been reset to default value',
          }}
        />

        <AspectInput
          aspect={config.camera.aspect}
          outputRatio={config.output.width / config.output.height}
          onChange={(value) => dispatch(updateCameraAspect(value))}
          onReset={() => dispatch(resetOption({ path: 'camera.aspect' }))}
        />
      </SettingsCard>
      {/* Scene Settings */}
      <SettingsCard label="Scene" Icon={Monitor}>
        <ColorInput
          label="Background"
          value={config.scene.background}
          onChange={(color) => dispatch(updateSceneBackground(color))}
          onReset={() => dispatch(resetOption({ path: 'scene.background' }))}
          notifyOnReset={{
            type: 'success',
            message: 'Scene background color has been reset to default value',
          }}
        />
        <CheckboxInput
          label="Transparent PNG background"
          helper="GIF is always opaque"
          checked={config.output.transparentBackground}
          onChange={(transparentBackground) =>
            dispatch(updateOutput({ transparentBackground }))
          }
          onReset={() =>
            dispatch(resetOption({ path: 'output.transparentBackground' }))
          }
          notifyOnReset={{
            type: 'success',
            message: 'Transparent PNG background has been reset to default',
          }}
        />
      </SettingsCard>
      {/* Lighting Settings */}
      <SettingsCard label="Lighting" Icon={Sun}>
        <div className="space-y-2">
          <h4 className="text-sm font-medium">Ambient Light</h4>
          <ColorInput
            label="Color"
            value={config.lighting.ambient.color}
            onChange={(color) => dispatch(updateAmbientLight({ color }))}
            onReset={() =>
              dispatch(resetOption({ path: 'lighting.ambient.color' }))
            }
            notifyOnReset={{
              type: 'success',
              message:
                'Ambiental Lighting color has been reset to default value',
            }}
          />
          <NumberInput
            label="Intensity"
            value={config.lighting.ambient.intensity}
            onChange={(value) =>
              dispatch(updateAmbientLight({ intensity: value }))
            }
            onReset={() =>
              dispatch(resetOption({ path: 'lighting.ambient.intensity' }))
            }
            range={CONFIG_RANGES.ambientIntensity}
            notifyOnReset={{
              type: 'success',
              message:
                'Ambient lighting Intensity has been reset to default value',
            }}
          />
        </div>
        <div className="space-y-2">
          <h4 className="text-sm font-medium">Directional Light</h4>
          <ColorInput
            label="Color"
            value={config.lighting.directional.color}
            onChange={(color) => dispatch(updateDirectionalLight({ color }))}
            onReset={() =>
              dispatch(resetOption({ path: 'lighting.directional.color' }))
            }
            notifyOnReset={{
              type: 'success',
              message:
                'Directional Lighting color has been reset to default value',
            }}
          />
          <NumberInput
            label="Intensity"
            value={config.lighting.directional.intensity}
            onChange={(value) =>
              dispatch(updateDirectionalLight({ intensity: value }))
            }
            onReset={() =>
              dispatch(resetOption({ path: 'lighting.directional.intensity' }))
            }
            range={CONFIG_RANGES.directionalIntensity}
            notifyOnReset={{
              type: 'success',
              message:
                'Direcional lighting intensity has been reset to default value',
            }}
          />
          <Vector3Input
            label="Position"
            value={config.lighting.directional.position}
            onChange={(axis, value) =>
              dispatch(updateDirectionalLight({ position: { [axis]: value } }))
            }
            path="lighting.directional.position"
          />
        </div>
      </SettingsCard>
      {/* Animation Settings */}
      <SettingsCard label="Animation" Icon={Play}>
        <NumberInput
          label="Total Frames"
          value={config.animation.totalFrames}
          onChange={(value) =>
            dispatch(updateAnimation({ totalFrames: value }))
          }
          onReset={() =>
            dispatch(resetOption({ path: 'animation.totalFrames' }))
          }
          range={CONFIG_RANGES.totalFrames}
          notifyOnReset={{
            type: 'success',
            message: 'Animation Frames has been reset to default value',
          }}
        />

        <NumberInput
          label="FPS"
          value={config.animation.fps}
          onChange={(value) => dispatch(updateAnimation({ fps: value }))}
          onReset={() => dispatch(resetOption({ path: 'animation.fps' }))}
          range={CONFIG_RANGES.fps}
          notifyOnReset={{
            type: 'success',
            message: 'Animation FPS has been reset to default value',
          }}
        />

        <div className="space-y-2">
          <SelectMenu
            label="Rotation Axis"
            options={['x', 'y', 'z']}
            value={config.animation.rotationAxis}
            onChange={(newValue) =>
              dispatch(
                updateAnimation({
                  rotationAxis: newValue,
                }),
              )
            }
          />
        </div>

        <CheckboxInput
          label="Auto rotate preview"
          helper={
            reducedMotion
              ? 'Preview only. The GIF always rotates. Your system prefers reduced motion, so the preview stays still.'
              : 'Preview only. The GIF always rotates.'
          }
          checked={config.animation.autoRotate}
          onChange={(autoRotate) => dispatch(updateAnimation({ autoRotate }))}
          onReset={() =>
            dispatch(resetOption({ path: 'animation.autoRotate' }))
          }
          notifyOnReset={{
            type: 'success',
            message: 'Auto rotate preview has been reset to default value',
          }}
        />
      </SettingsCard>
      {/* Model Settings */}
      <SettingsCard label="Model" Icon={Box}>
        <Vector3Input
          label="Position"
          value={config.model.position}
          onChange={(axis, value) =>
            dispatch(updateModelPosition({ [axis]: value }))
          }
          path="model.position"
          range={CONFIG_RANGES.modelPosition}
        />

        <NumberInput
          label="Default Size"
          value={config.model.defaultSize}
          onChange={(value) => dispatch(updateModelSize(value))}
          onReset={() => dispatch(resetOption({ path: 'model.defaultSize' }))}
          range={CONFIG_RANGES.modelSize}
          notifyOnReset={{
            type: 'success',
            message: 'Model default size has been reset to default value',
          }}
        />
      </SettingsCard>
      {/* Output Settings */}
      <SettingsCard label="Output" Icon={Download}>
        <NumberInput
          label="Width"
          value={config.output.width}
          onChange={(value) => dispatch(updateOutput({ width: value }))}
          onReset={() => dispatch(resetOption({ path: 'output.width' }))}
          range={CONFIG_RANGES.outputSize}
          notifyOnReset={{
            type: 'success',
            message: 'Output width has been reset to default value',
          }}
        />

        <NumberInput
          label="Height"
          value={config.output.height}
          onChange={(value) => dispatch(updateOutput({ height: value }))}
          onReset={() => dispatch(resetOption({ path: 'output.height' }))}
          range={CONFIG_RANGES.outputSize}
          notifyOnReset={{
            type: 'success',
            message: 'Output Height has been reset to default value',
          }}
        />

        <p>PNG + GIF are generated on every run.</p>

        <NumberInput
          label="Quality (higher is better)"
          value={gifQualityToUi(config.output.quality)}
          onChange={(value) =>
            dispatch(updateOutput({ quality: gifQualityFromUi(value) }))
          }
          onReset={() => dispatch(resetOption({ path: 'output.quality' }))}
          range={CONFIG_RANGES.gifQuality}
          notifyOnReset={{
            type: 'success',
            message: 'Output quality has been reset to default value',
          }}
        />
      </SettingsCard>
    </div>
  );
};

export default Settings;
