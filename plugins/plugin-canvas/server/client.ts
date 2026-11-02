import type { CanvasConfig } from './config'

// Stub Type
// TODO Complete this class/interface/type

/**
 * A course the user is enrolled in on Canvas.
 */
export interface CanvasCourse {
    /** Canvas id of the course */
    id: string
    /** Name of the course */
    name: string
    /** Name of the term the course belongs to */
    termName: string
    /** Start of the term, or null if Canvas does not provide it */
    termStartAt: Date | null
    /** End of the term, or null if Canvas does not provide it */
    termEndAt: Date | null
}

/**
 * An assignment, quiz or other gradable item of a course on Canvas.
 */
export interface CanvasAssignment {
    /** Canvas id of the assignment */
    id: string
    /** Canvas id of the course the assignment belongs to */
    courseId: string
    /** Name of the assignment */
    name: string
    /** Description of the assignment */
    description: string
    /** Link to the assignment on Canvas */
    htmlUrl: string
    /** Due time, or null if the assignment has none */
    dueAt: Date | null
    /** Whether the assignment is a quiz */
    isQuiz: boolean
    /** Whether the user has submitted the assignment */
    submitted: boolean
}

/**
 * Talks to the Canvas REST API on behalf of one Canvas SourceProviderInstance.
 */
export interface CanvasClient {
    /**
     * Check that the instance is reachable and the token is accepted.
     *
     * @param config instance and token to check
     * @returns true if Canvas accepted the token
     * @post nothing on Canvas is changed
     */
    validate(config: CanvasConfig): Promise<boolean>

    /**
     * List the courses the user is actively enrolled in.
     *
     * @param config instance and token of the user
     * @returns every active course of the user
     * @pre `validate(config)` resolves to true
     * @post nothing on Canvas is changed
     */
    listCourses(config: CanvasConfig): Promise<CanvasCourse[]>

    /**
     * List the assignments of a course, following every page.
     *
     * @param config instance and token of the user
     * @param courseId Canvas id of the course
     * @returns every assignment of the course visible to the user
     * @pre `validate(config)` resolves to true
     * @pre `courseId` is one of the courses returned by `listCourses`
     * @post nothing on Canvas is changed
     */
    listAssignments(config: CanvasConfig, courseId: string): Promise<CanvasAssignment[]>
}
