/// <reference types="node" />
import * as v from "vitest"
import * as rd from "../src/main.ts"




v.describe("Err", () => {
  v.it("creates instances of Err with the correct properties", () => {
    const error = new rd.Err("Something went wrong")

    v.expect(error).toBeInstanceOf(Error)
    v.expect(error).toBeInstanceOf(rd.Err)
    v.expect(error.name).toBe("Instrumentality-Road-Error")
    v.expect(error.message).toBe("Something went wrong")
  })
})



v.describe("err should do the EXACT same as the Err constructor", () => {
  v.it("creates instances of Err with the correct properties using the err function", () => {
    const error = rd.err("Something went wrong")

    v.expect(error).toBeInstanceOf(Error)
    v.expect(error).toBeInstanceOf(rd.Err)
    v.expect(error.name).toBe("Instrumentality-Road-Error")
    v.expect(error.message).toBe("Something went wrong")
  })
})



