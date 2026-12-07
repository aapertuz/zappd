import {
  type CatalogArchetypeId,
  AMAZINGHAND_ARCHETYPE,
  DUAL_SCORPION_ARCHETYPE,
  IRIS02_ARCHETYPE,
  GRUMPY_DESK_PET_ARCHETYPE,
  HEX_B12_ARCHETYPE,
  OPEN_QUADRUPED_ARCHETYPE,
  PARAMETRIC_MULTIROTOR_ARCHETYPE,
  POPPY_ARCHETYPE,
  QUADCOPTER_ARCHETYPE,
  REACHY_MINI_ARCHETYPE,
  ROBOTIC_ARM_ARCHETYPE,
  ROVER_ARCHETYPE,
} from '@/shared/domain';

import amazingHand from '@/assets/images/assembly-previews/amazinghand_v1.png';
import dualScorpion from '@/assets/images/assembly-previews/dual_scorpion_v1.png';
import grumpyDeskPet from '@/assets/images/assembly-previews/grumpy_desk_pet_v2.png';
import hexB12 from '@/assets/images/assembly-previews/hex_b12_v1.png';
import quadruped from '@/assets/images/assembly-previews/open_quadruped_v1.png';
import rover from '@/assets/images/assembly-previews/open_source_rover_v1.png';
import multirotor from '@/assets/images/assembly-previews/parametric_multirotor_v1.png';
import poppy from '@/assets/images/assembly-previews/poppy_humanoid_v1.png';
import drone from '@/assets/images/assembly-previews/quadcopter_drone_v1.png';
import reachy from '@/assets/images/assembly-previews/reachy_mini_v1.png';
import arm from '@/assets/images/assembly-previews/robotic_arm_3dof_v1.png';
import iris02 from '@/assets/images/assembly-previews/robotic_eye_v2.png';

export const previewImages: Readonly<Record<CatalogArchetypeId, number>> = {
  [OPEN_QUADRUPED_ARCHETYPE.archetypeId]: quadruped,
  [ROVER_ARCHETYPE.archetypeId]: rover,
  [PARAMETRIC_MULTIROTOR_ARCHETYPE.archetypeId]: multirotor,
  [POPPY_ARCHETYPE.archetypeId]: poppy,
  [QUADCOPTER_ARCHETYPE.archetypeId]: drone,
  [REACHY_MINI_ARCHETYPE.archetypeId]: reachy,
  [ROBOTIC_ARM_ARCHETYPE.archetypeId]: arm,
  [DUAL_SCORPION_ARCHETYPE.archetypeId]: dualScorpion,
  [AMAZINGHAND_ARCHETYPE.archetypeId]: amazingHand,
  [HEX_B12_ARCHETYPE.archetypeId]: hexB12,
  [IRIS02_ARCHETYPE.archetypeId]: iris02,
  [GRUMPY_DESK_PET_ARCHETYPE.archetypeId]: grumpyDeskPet,
};
