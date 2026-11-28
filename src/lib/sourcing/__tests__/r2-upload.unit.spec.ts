const mockSend = jest.fn()

jest.mock("@aws-sdk/client-s3", () => ({
  S3Client: jest.fn(() => ({ send: mockSend })),
  PutObjectCommand: jest.fn((input: unknown) => ({ put: input })),
  DeleteObjectCommand: jest.fn((input: unknown) => ({ del: input })),
}))

import { deletePublicObject } from "../r2-upload"

describe("deletePublicObject", () => {
  const env = { ...process.env }
  beforeEach(() => {
    mockSend.mockReset()
    process.env.R2_ENDPOINT = "https://r2.example"
    process.env.R2_ACCESS_KEY_ID = "id"
    process.env.R2_SECRET_ACCESS_KEY = "secret"
    process.env.R2_BUCKET = "bucket"
  })
  afterAll(() => {
    process.env = env
  })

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
