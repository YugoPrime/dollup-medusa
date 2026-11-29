const mockSend = jest.fn()

jest.mock("@aws-sdk/client-s3", () => ({
  S3Client: jest.fn(() => ({ send: mockSend })),
  PutObjectCommand: jest.fn((input: unknown) => ({ put: input })),
  DeleteObjectCommand: jest.fn((input: unknown) => ({ del: input })),
}))

import { deletePublicObject, uploadPublicObject } from "../r2-upload"

const env = { ...process.env }
beforeEach(() => {
  mockSend.mockReset()
  process.env.R2_ENDPOINT = "https://r2.example"
  process.env.R2_ACCESS_KEY_ID = "id"
  process.env.R2_SECRET_ACCESS_KEY = "secret"
  process.env.R2_BUCKET = "bucket"
  process.env.R2_PUBLIC_URL = "https://img.example/"
})
afterAll(() => {
  process.env = env
})

describe("uploadPublicObject", () => {
  const body = Buffer.from("x")

  it("keeps the year-long immutable cache by default", async () => {
    const url = await uploadPublicObject({ key: "stories/a.jpg", body, contentType: "image/jpeg" })
    expect(url).toBe("https://img.example/stories/a.jpg")
    expect(mockSend.mock.calls[0][0].put.CacheControl).toBe("public, max-age=31536000, immutable")
  })

  it("uses the given cacheControl", async () => {
    await uploadPublicObject({ key: "reviews/o/a.jpg", body, contentType: "image/jpeg", cacheControl: "no-store" })
    expect(mockSend.mock.calls[0][0].put).toMatchObject({
      Bucket: "bucket",
      Key: "reviews/o/a.jpg",
      CacheControl: "no-store",
    })
  })
})

describe("deletePublicObject", () => {

  it("deletes the key from the public bucket", async () => {
    await deletePublicObject("reviews/order_1/abc.jpg")
    expect(mockSend).toHaveBeenCalledWith({ del: { Bucket: "bucket", Key: "reviews/order_1/abc.jpg" } })
  })

  it("throws when the bucket isn't set", async () => {
    delete process.env.R2_BUCKET
    await expect(deletePublicObject("reviews/x.jpg")).rejects.toThrow("R2 not configured")
    expect(mockSend).not.toHaveBeenCalled()
  })
})
