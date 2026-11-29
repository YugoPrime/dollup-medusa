import { Module } from "@medusajs/framework/utils"

import ReviewModuleService from "./service"

export const REVIEW_MODULE = "review"

export type {
  ReviewRequestDTO,
  ReviewDTO,
  ReviewPhotoDTO,
  ReviewAskedVia,
  ReviewPhotoStatus,
} from "./service"

export default Module(REVIEW_MODULE, {
  service: ReviewModuleService,
})
