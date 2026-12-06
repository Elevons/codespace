export function ReadOption(args: readonly string[], optionName: string): string | undefined
{
    const equalsArgument = args.find((argument) => argument.startsWith(optionName + '='))
    if (equalsArgument !== undefined)
    {
        return equalsArgument.slice(optionName.length + 1)
    }

    const index = args.indexOf(optionName)
    return index >= 0 ? args[index + 1] : undefined
}
