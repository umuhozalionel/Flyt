"use client"

import { ALL_FEATURES_OFF, type FeatureSwitches } from "./compliance"
import * as api from "./api"
import { useLive } from "./use-live"

/** Step 20: which regulated features are on (all off until loaded). */
export function useFeatures(): FeatureSwitches {
  return useLive(api.getFeatureSwitches, ["compliance"]).data ?? ALL_FEATURES_OFF
}
