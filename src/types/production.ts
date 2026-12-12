import type { SeasonPick } from './season'
import type { CardDesign, SlideBrand } from '@/components/Presentation/cards'
import type { GraphicsKit } from '@/stores/graphicsStore'

export interface ProductionPick {
  game: Pick<SeasonPick['game'], 'id' | 'projectPath' | 'name' | 'videoPath' | 'videoUrl'> & {
    sourceDuration?: number
  }
  clip: Pick<SeasonPick['clip'], 'id' | 'name' | 'start' | 'end'>
}

export type ProductionSlide = {
  title: string
  pauseAfter?: boolean
} & (
  | { kind: 'play'; pick: ProductionPick }
  | { kind: 'comparison'; left: ProductionPick; right: ProductionPick }
  | { kind: 'card'; seconds: number; design: Omit<CardDesign, 'title'> }
)

export interface ProductionPlan {
  title: string
  slides: ProductionSlide[]
  transitions: 'dip' | 'cut'
  drawings: boolean
  narration: boolean
  cardBrand?: SlideBrand
  intro?: {
    title: string
    context: string
    brand?: Pick<GraphicsKit, 'primary' | 'accent' | 'logo'>
  }
}
